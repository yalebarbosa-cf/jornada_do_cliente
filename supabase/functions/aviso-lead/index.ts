// Envia a notificação de "lead novo" para os aparelhos da Yali.
// GET  -> devolve a chave pública de notificações (criada aqui mesmo na primeira vez)
// POST -> chamado pelo banco quando entra um lead pelo formulário (protegido por x-aviso-token)
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-aviso-token, apikey, authorization",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (d: unknown, s = 200) =>
  new Response(JSON.stringify(d), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

async function segredo(nome: string): Promise<string | null> {
  const { data } = await db.from("app_segredos").select("valor").eq("nome", nome).maybeSingle();
  return data?.valor ?? null;
}

function b64url(bytes: Uint8Array): string {
  let s = "";
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function deB64url(s: string): Uint8Array {
  const p = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return Uint8Array.from(atob(p), (c) => c.charCodeAt(0));
}

// Chaves VAPID: geradas no servidor e guardadas em app_segredos (nunca saem daqui)
async function chaves(): Promise<{ publica: string; privada: string }> {
  let pub = await segredo("vapid_publica");
  let priv = await segredo("vapid_privada");
  if (pub && priv) return { publica: pub, privada: priv };
  const par = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", par.privateKey);
  const x = deB64url(jwk.x!), y = deB64url(jwk.y!);
  const bruta = new Uint8Array(65);
  bruta[0] = 4; bruta.set(x, 1); bruta.set(y, 33);
  pub = b64url(bruta);
  priv = jwk.d!;
  await db.from("app_segredos").upsert([
    { nome: "vapid_publica", valor: pub },
    { nome: "vapid_privada", valor: priv },
  ], { onConflict: "nome", ignoreDuplicates: true });
  // relê, para o caso de duas chamadas simultâneas
  return { publica: (await segredo("vapid_publica"))!, privada: (await segredo("vapid_privada"))! };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  if (req.method === "GET") {
    const k = await chaves();
    return json({ chave_publica: k.publica });
  }

  if (req.method !== "POST") return json({ erro: "método não aceito" }, 405);

  const token = await segredo("aviso_token");
  if (!token || req.headers.get("x-aviso-token") !== token) return json({ erro: "não autorizado" }, 401);

  const lead = await req.json().catch(() => ({}));
  const k = await chaves();
  webpush.setVapidDetails("https://yalebarbosa-cf.github.io/jornada_do_cliente/", k.publica, k.privada);

  let q = db.from("push_inscricoes").select("id, endpoint, p256dh, auth");
  if (lead.owner_id) q = q.eq("owner_id", lead.owner_id);
  const { data: inscricoes } = await q;

  const corpo = [lead.origem, lead.renda].filter(Boolean).join(" · ");
  const msg = JSON.stringify({
    title: "Lead novo: " + (lead.nome || "sem nome"),
    body: corpo || "Entrou um novo contato pelo formulário.",
    url: "./#funil",
  });

  let enviados = 0;
  for (const s of inscricoes ?? []) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, msg, { TTL: 86400 });
      enviados++;
    } catch (e) {
      const st = (e as { statusCode?: number }).statusCode;
      if (st === 404 || st === 410) await db.from("push_inscricoes").delete().eq("id", s.id); // aparelho desinstalou
    }
  }
  return json({ enviados });
});
