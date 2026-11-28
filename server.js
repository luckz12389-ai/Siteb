const express = require('express'), crypto = require('crypto'), fs = require('fs'), path = require('path');
const { OAuth2Client } = require('google-auth-library');
const E = process.env, PORT = E.PORT || 3000, MAIN = String(E.MAIN_GROUP_ID || '377403954');
const ADMINS = [...new Set(['luckz12389@gmail.com', ...(E.ADMIN_EMAILS || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean)])];
const FALLBACK_LOGO = 'https://tr.rbxcdn.com/180DAY-c0cafb1cc34c3cdd13ca98a9ad1ac6c8/150/150/Image/Png/noFilter';
const CAN = !!E.ROBLOX_API_KEY;
if (!E.SESSION_SECRET) console.warn('⚠ Defina SESSION_SECRET: sem ele ninguém consegue verificar nem entrar como admin.');

/* divisões por ID: padrão + ajustes por variável */
const DIVS = [['253480589', 'CIE'], ['394529632', 'Brigada de Infantaria'], ['899647461', 'BPE'], ['987743957', 'BAC'], ['251888500', 'BFE']].map(([id, name]) => ({ id, name }));
try {
  for (const d of JSON.parse(E.DIVISIONS || '[]')) {
    const i = DIVS.findIndex((x) => x.id === String(d.id));
    i >= 0 ? Object.assign(DIVS[i], d, { id: String(d.id) }) : DIVS.push({ ...d, id: String(d.id) });
  }
} catch { console.error('⚠ DIVISIONS inválido'); }
const GIDS = [MAIN, ...DIVS.map((d) => d.id)];

/* ---------- banco: PostgreSQL (DATABASE_URL) ou arquivo em volume ---------- */
let db = { roles: {}, groups: {}, open: true, blocked: {}, pay: { mp: true, manual: { on: false, key: '', info: '' } },
  orders: [], logs: [], queue: [], verif: {}, coupons: {}, notices: [], medals: {}, requests: [] };
let pg = null; const DIR = E.DATA_DIR || path.join(__dirname, 'data'), DBF = path.join(DIR, 'db.json');
async function init() {
  if (E.DATABASE_URL) {
    const { Pool } = require('pg');
    pg = new Pool({ connectionString: E.DATABASE_URL, ssl: /railway\.internal|localhost/.test(E.DATABASE_URL) ? false : { rejectUnauthorized: false } });
    await pg.query('create table if not exists kv(k text primary key, v jsonb not null)');
    const r = await pg.query("select v from kv where k='db'"); if (r.rows[0]) db = { ...db, ...r.rows[0].v };
    console.log('Banco: PostgreSQL');
  } else {
    fs.mkdirSync(DIR, { recursive: true });
    try { db = { ...db, ...JSON.parse(fs.readFileSync(DBF, 'utf8')) }; } catch {}
    console.log('Banco: arquivo ' + DBF + (E.DATA_DIR ? '' : ' (⚠ sem Volume os dados somem a cada deploy)'));
  }
}
async function flush() {
  const j = JSON.stringify(db);
  if (pg) await pg.query("insert into kv(k,v) values('db',$1) on conflict(k) do update set v=excluded.v", [j]);
  else { fs.writeFileSync(DBF + '.tmp', j); fs.renameSync(DBF + '.tmp', DBF); }
}
let tm; const save = () => { clearTimeout(tm); tm = setTimeout(() => flush().catch((e) => console.error('save', e.message)), 400); };
['SIGTERM', 'SIGINT'].forEach((s) => process.on(s, async () => { await flush().catch(() => {}); process.exit(0); }));
const rid8 = () => crypto.randomBytes(4).toString('hex');

/* ---------- sessão assinada ---------- */
const mac = (p) => crypto.createHmac('sha256', E.SESSION_SECRET).update(p).digest('base64url');
const sign = (o) => { const p = Buffer.from(JSON.stringify(o)).toString('base64url'); return p + '.' + mac(p); };
const unsign = (t) => {
  if (!t || !E.SESSION_SECRET) return; const [p, s] = t.split('.'); if (!s) return;
  const e = mac(p); if (s.length !== e.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(e))) return;
  try { const o = JSON.parse(Buffer.from(p, 'base64url')); if (!o.exp || o.exp > Date.now()) return o; } catch {}
};
const parseCookies = (h = '') => Object.fromEntries(h.split(';').map((c) => c.trim().split('=')).filter((a) => a[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));

/* ---------- Roblox (leitura pública, por ID) ---------- */
const cache = new Map();
async function rb(url, opt = {}, ttl = 0) {
  const k = !opt.method && ttl ? url : null;
  if (k) { const c = cache.get(k); if (c && c.t > Date.now()) return c.d; }
  const r = await fetch(url, { ...opt, headers: { 'Content-Type': 'application/json', ...(opt.headers || {}) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.message || d.errors?.[0]?.message || d.error || `Erro ${r.status} em ${new URL(url).host}`);
  if (k) cache.set(k, { t: Date.now() + ttl, d }); return d;
}
const roles = async (gid, ttl = 30000) => (await rb(`https://groups.roblox.com/v1/groups/${gid}/roles`, {}, ttl)).roles;
const userInfo = (id) => rb('https://users.roblox.com/v1/users/' + id, {}, 30000).catch(() => { throw new Error('ID de usuário Roblox não encontrado'); });
const userGroups = async (id) => (await rb(`https://groups.roblox.com/v2/users/${id}/groups/roles`)).data;
const headshot = async (id) => (await rb(`https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${id}&size=150x150&format=Png`, {}, 3e5).catch(() => ({ data: [] }))).data?.[0]?.imageUrl;
const sellable = (r) => r.rank > 0 && r.rank < 255;
const uid_ = (v) => { const n = Number(String(v).trim()); if (!Number.isInteger(n) || n <= 0) throw new Error('Informe um ID numérico válido'); return n; };
async function groups() {
  const icons = await rb(`https://thumbnails.roblox.com/v1/groups/icons?groupIds=${GIDS.join(',')}&size=420x420&format=Png&isCircular=false`, {}, 3e5).catch(() => ({ data: [] }));
  return Promise.all(GIDS.map(async (id, i) => {
    const d = DIVS[i - 1] || {}, g = await rb('https://groups.roblox.com/v1/groups/' + id, {}, 6e4).catch(() => ({}));
    return { id, main: i === 0, name: d.name || g.name || id, desc: d.description || (i ? g.description || '' : ''), commander: d.commander || '',
      image: d.image || icons.data?.find((x) => x.targetId == id)?.imageUrl || (i ? '' : FALLBACK_LOGO), members: g.memberCount };
  }));
}
const gname = async (gid) => (await groups()).find((g) => g.id === gid)?.name || gid;

/* ---------- aplicação de cargo, logs, avisos ---------- */
async function setRole(gid, uid, roleId) {
  const oc = (p, o = {}) => rb('https://apis.roblox.com/cloud/v2/' + p, { ...o, headers: { 'x-api-key': E.ROBLOX_API_KEY } });
  const m = (await oc(`groups/${gid}/memberships?maxPageSize=1&filter=${encodeURIComponent(`user == 'users/${uid}'`)}`)).groupMemberships?.[0];
  if (!m) throw new Error('Usuário não é membro do grupo');
  await oc(m.path, { method: 'PATCH', body: JSON.stringify({ role: `groups/${gid}/roles/${roleId}` }) });
}
async function giveRole(o) {
  if (CAN) { await setRole(o.gid, o.uid, o.roleId); return true; }
  db.queue.push({ id: rid8(), t: Date.now(), ...o }); save(); return false;
}
function notify(title, fields, color = 0x4a9d3f) {
  if (!E.DISCORD_WEBHOOK_URL) return;
  fetch(E.DISCORD_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ embeds: [{ title, color, fields: fields.map(([name, value]) => ({ name, value: String(value).slice(0, 300) || '—', inline: true })), timestamp: new Date().toISOString() }] }) }).catch(() => {});
}
function log(o) {
  db.logs.unshift({ id: rid8(), t: Date.now(), ...o }); db.logs.length = Math.min(db.logs.length, 5000); save();
  if (['promo', 'rebaixa', 'loja', 'medal'].includes(o.type))
    notify({ promo: '⬆ Promoção', rebaixa: '⬇ Rebaixamento', loja: '🛒 Compra', medal: '🏅 Condecoração' }[o.type],
      [['Jogador', `${o.uname} (${o.uid})`], ['Grupo', o.gname], ['De → Para', `${o.from || '—'} → ${o.to}`], ['Motivo', o.reason], ['Por', o.by?.includes('@') ? 'Comando' : o.by]]);
}
async function step(gid, uid, dir) {
  const cur = (await userGroups(uid)).find((x) => x.group.id == gid); if (!cur) throw new Error('Jogador não está neste grupo');
  const rl = (await roles(gid, 0)).filter(sellable).sort((a, b) => a.rank - b.rank), i = rl.findIndex((r) => r.id === cur.role.id);
  if (i < 0) throw new Error('O cargo atual não pode ser alterado');
  const n = rl[i + (dir > 0 ? 1 : -1)]; if (!n) throw new Error('Limite da hierarquia');
  return { cur: cur.role, n };
}
async function movePlayer({ gid, uid, dir, reason, by, tag = '' }) {
  const { cur, n } = await step(gid, uid, dir), u = await userInfo(uid), gn = await gname(gid);
  const done = await giveRole({ gid, gname: gn, uid, uname: u.name, roleId: n.id, roleName: n.name, from: cur.name, reason, by });
  log({ type: dir > 0 ? 'promo' : 'rebaixa', gid, gname: gn, uid, uname: u.name, from: cur.name, to: n.name, reason: reason + tag + (done ? '' : ' (aguardando aplicação)'), by });
  return { from: cur.name, to: n.name, applied: done };
}
async function fulfill(o, by) {
  try {
    const cur = (await userGroups(o.uid)).find((x) => x.group.id == o.gid);
    const done = await giveRole({ gid: o.gid, gname: o.gname, uid: o.uid, uname: o.uname, roleId: o.roleId, roleName: o.roleName, from: cur?.role.name || '—', reason: 'Compra #' + o.id, by, src: o.id });
    o.status = done ? 'entregue' : 'fila'; o.err = '';
    log({ type: 'loja', gid: o.gid, gname: o.gname, uid: o.uid, uname: o.uname, from: cur?.role.name || '—', to: o.roleName, reason: `Compra #${o.id}${done ? '' : ' (aguardando aplicação)'}`, by });
  } catch (e) { o.status = 'erro'; o.err = e.message; }
  save();
}
const rcfg = (gid, rid) => ({ sale: false, price: 0, auto: true, desc: '', blocked: false, reason: '', min: 0, ...(db.roles[`${gid}:${rid}`] || {}) });
const couponFor = (code, gid) => {
  if (!code) return null; const c = db.coupons[String(code).trim().toUpperCase()];
  if (!c || !c.on) throw new Error('Cupom inválido');
  if (c.exp && c.exp < Date.now()) throw new Error('Cupom expirado');
  if (c.max > 0 && c.used >= c.max) throw new Error('Cupom esgotado');
  if (c.gid && c.gid !== gid) throw new Error('Cupom não vale para este grupo');
  return c;
};
const finalPrice = (p, c) => Math.max(0, Math.round(p * (1 - (c?.pct || 0) / 100) * 100) / 100);

/* ---------- app ---------- */
const app = express(); app.set('trust proxy', 1); app.use(express.json({ limit: '100kb' }));
const gclient = new OAuth2Client(E.GOOGLE_CLIENT_ID);
app.use((q, s, n) => {
  const c = parseCookies(q.headers.cookie); q.sid = unsign(c.sid)?.id;
  if (!q.sid && E.SESSION_SECRET) { q.sid = crypto.randomUUID(); s.append('Set-Cookie', `sid=${sign({ id: q.sid, exp: Date.now() + 365 * 864e5 })}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${q.secure ? '; Secure' : ''}`); }
  const a = unsign(c.adm); q.admin = a && ADMINS.includes(a.email) ? a.email : null;
  q.v = db.verif[q.sid]; n();
});
const hits = new Map(); setInterval(() => hits.clear(), 6e5);
const h = (f) => (q, s) => Promise.resolve().then(() => f(q, s)).catch((e) => s.status(400).json({ error: e.message }));
const admin = (q, s, n) => (q.admin ? n() : s.status(403).json({ error: 'Apenas administradores' }));
const member = (q, s, n) => (q.v?.ok || q.admin ? n() : s.status(403).json({ error: 'Verifique sua conta Roblox para acessar' }));
const okGroup = (g) => { if (!GIDS.includes(String(g))) throw new Error('Grupo inválido'); return String(g); };
const mask = (l, q) => ({ ...l, by: q.admin ? l.by : l.by?.includes('@') ? 'Comando' : l.by });
const isIn = (o, q) => o.uid == q.v?.uid;

app.get('/health', (q, s) => s.send('ok'));
app.get('/api/site', h(async (q, s) => {
  const gs = await groups();
  s.json({ name: E.SITE_NAME || 'Exército Brasileiro', accent: E.ACCENT || '#4a9d3f', logo: gs[0].image, groups: gs, google: E.GOOGLE_CLIENT_ID || '', admin: q.admin,
    me: q.v?.ok ? { id: q.v.uid, name: q.v.name, avatar: await headshot(q.v.uid) } : null, secret: !!E.SESSION_SECRET,
    pay: { mp: !!E.MP_ACCESS_TOKEN && db.pay.mp, manual: db.pay.manual.on ? { key: db.pay.manual.key, info: db.pay.manual.info } : null } });
}));
app.post('/api/auth/google', h(async (q, s) => {
  const t = await gclient.verifyIdToken({ idToken: q.body.credential, audience: E.GOOGLE_CLIENT_ID });
  const p = t.getPayload(), email = (p.email || '').toLowerCase();
  if (!p.email_verified || !ADMINS.includes(email)) throw new Error('Este Gmail não tem permissão de administrador');
  s.append('Set-Cookie', `adm=${sign({ email, exp: Date.now() + 7 * 864e5 })}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${q.secure ? '; Secure' : ''}`); s.json({ ok: true });
}));
app.post('/api/auth/logout', (q, s) => { s.append('Set-Cookie', 'adm=; Path=/; Max-Age=0'); s.json({ ok: true }); });

/* verificação por ID */
app.post('/api/verify/start', h(async (q, s) => {
  if (!q.sid) throw new Error('Servidor sem SESSION_SECRET');
  const k = q.ip, c = (hits.get(k) || 0) + 1; hits.set(k, c); if (c > 30) throw new Error('Muitas tentativas, aguarde alguns minutos');
  const id = uid_(q.body.id), u = await userInfo(id);
  for (const [k2, v] of Object.entries(db.verif)) if (!v.ok && Date.now() - (v.t || 0) > 864e5) delete db.verif[k2];
  db.verif[q.sid] = { uid: id, name: u.name, t: Date.now(), code: 'EB-' + crypto.randomBytes(3).toString('hex').toUpperCase(), ok: false }; save();
  s.json({ ok: true });
}));
app.post('/api/verify/check', h(async (q, s) => {
  const v = q.v; if (!v) throw new Error('Inicie a verificação primeiro');
  const u = await rb('https://users.roblox.com/v1/users/' + v.uid);
  if (!(u.description || '').includes(v.code)) throw new Error('Código não encontrado na descrição do perfil. Salve o perfil e tente de novo.');
  v.ok = true; v.at = Date.now(); save(); log({ type: 'verif', uid: v.uid, uname: v.name, gid: MAIN, reason: 'Conta verificada', by: 'Sistema' }); s.json({ ok: true });
}));
app.post('/api/verify/unlink', (q, s) => { delete db.verif[q.sid]; save(); s.json({ ok: true }); });
app.get('/api/verify/state', (q, s) => s.json(q.v ? { id: q.v.uid, name: q.v.name, ok: !!q.v.ok, code: q.v.ok ? undefined : q.v.code } : {}));

/* ---------- área de membros (exige verificação) ---------- */
app.get('/api/me', member, h(async (q, s) => {
  const v = q.v; if (!v) return s.json({ admin: true });
  const [u, av, ug] = await Promise.all([userInfo(v.uid), headshot(v.uid), userGroups(v.uid)]);
  const gl = await Promise.all(ug.map(async (x) => {
    const gid = String(x.group.id), cfg = GIDS.includes(gid); let idx = null, total = null;
    if (cfg) { const rl = (await roles(gid).catch(() => [])).filter(sellable).sort((a, b) => a.rank - b.rank); total = rl.length; idx = rl.findIndex((r) => r.id === x.role.id); }
    return { id: gid, name: x.group.name, members: x.group.memberCount, role: x.role.name, rank: x.role.rank, configured: cfg, idx, total };
  }));
  s.json({ user: { id: v.uid, name: v.name, display: u.displayName, created: u.created, avatar: av, since: v.at }, groups: gl,
    medals: db.medals[v.uid] || [], timeline: db.logs.filter((l) => isIn(l, q) && l.type !== 'config').slice(0, 15).map((l) => mask(l, q)),
    orders: db.orders.filter((o) => isIn(o, q)).sort((a, b) => b.t - a.t).slice(0, 20), requests: db.requests.filter((r) => isIn(r, q)).sort((a, b) => b.t - a.t).slice(0, 20) });
}));
app.get('/api/home', member, h(async (q, s) => {
  const gs = await groups(), a = !!q.admin;
  s.json({ notices: db.notices.slice(0, 5), activity: db.logs.filter((l) => l.type !== 'config' && l.type !== 'verif').slice(0, 6).map((l) => mask(l, q)),
    stats: { members: gs.reduce((n, g) => n + (g.members || 0), 0), divisions: gs.length - 1, promos: db.logs.filter((l) => l.type === 'promo').length, medals: Object.values(db.medals).reduce((n, m) => n + m.length, 0) },
    admin: a ? { orders: db.orders.filter((o) => ['pendente', 'pago', 'erro'].includes(o.status)).length, requests: db.requests.filter((r) => r.status === 'pendente').length, queue: db.queue.length } : null,
    mine: q.v ? { requests: db.requests.filter((r) => isIn(r, q) && r.status === 'pendente').length } : null });
}));
app.get('/api/hier/:gid', member, h(async (q, s) => s.json((await roles(okGroup(q.params.gid))).sort((a, b) => b.rank - a.rank))));
app.get('/api/hier/:gid/:rid', member, h(async (q, s) => {
  const d = await rb(`https://groups.roblox.com/v1/groups/${okGroup(q.params.gid)}/roles/${Number(q.params.rid)}/users?limit=100&sortOrder=Asc`, {}, 30000);
  s.json(d.data.map((u) => ({ id: u.userId, name: u.username })));
}));
app.get('/api/logs', member, (q, s) => {
  const { gid, type, q: k } = q.query, t = String(k || '').toLowerCase();
  s.json(db.logs.filter((l) => (q.admin || l.type !== 'config') && (!gid || l.gid == gid) && (!type || l.type === type) && (!t || `${l.uname} ${l.uid} ${l.reason}`.toLowerCase().includes(t))).slice(0, 200).map((l) => mask(l, q)));
});

/* loja */
app.get('/api/shop', member, h(async (q, s) => {
  const gs = await groups(), shop = [];
  for (const g of gs) {
    const rl = (await roles(g.id).catch(() => [])).filter(sellable).sort((a, b) => b.rank - a.rank).map((r) => ({ id: r.id, name: r.name, rank: r.rank, ...rcfg(g.id, r.id) })).filter((r) => r.sale && r.price > 0);
    if (rl.length) shop.push({ gid: g.id, name: g.name, image: g.image, closed: db.groups[g.id]?.open === false, roles: rl });
  }
  const mine = q.v ? (await userGroups(q.v.uid).catch(() => [])).map((x) => [String(x.group.id), x.role.rank]) : [];
  s.json({ open: db.open, userBlocked: q.v ? db.blocked[q.v.uid] || null : null, myRanks: Object.fromEntries(mine), shop });
}));
app.post('/api/coupon', member, h(async (q, s) => {
  const gid = okGroup(q.body.gid), c = couponFor(q.body.code, gid), role = (await roles(gid)).find((r) => r.id === Number(q.body.roleId)), p = rcfg(gid, role?.id).price;
  s.json({ pct: c.pct, price: finalPrice(p, c) });
}));
app.post('/api/order', member, h(async (q, s) => {
  const v = q.v; if (!v?.ok) throw new Error('Verifique sua conta Roblox antes de comprar');
  const gid = okGroup(q.body.gid), rid = Number(q.body.roleId), method = q.body.method;
  if (!db.open) throw new Error('A loja está fechada');
  if (db.groups[gid]?.open === false) throw new Error('Compras deste grupo estão bloqueadas');
  if (db.blocked[v.uid]) throw new Error('Compras bloqueadas para sua conta' + (db.blocked[v.uid].reason ? ': ' + db.blocked[v.uid].reason : ''));
  const role = (await roles(gid)).find((r) => r.id === rid), rc = rcfg(gid, rid);
  if (!role || !sellable(role) || !rc.sale || !(rc.price > 0)) throw new Error('Cargo não está à venda');
  if (rc.blocked) throw new Error('Cargo bloqueado para compra' + (rc.reason ? ': ' + rc.reason : ''));
  const cur = (await userGroups(v.uid)).find((x) => x.group.id == gid);
  if (!cur) throw new Error('Você precisa entrar no grupo antes de comprar');
  if (cur.role.rank >= role.rank) throw new Error('Você já tem este cargo ou um superior');
  if (rc.min > 0 && cur.role.rank < rc.min) throw new Error(`Requer rank mínimo ${rc.min} neste grupo`);
  if (db.orders.some((o) => o.uid == v.uid && o.roleId === rid && o.gid === gid && ['pendente', 'pago', 'fila'].includes(o.status) && Date.now() - o.t < 36e5)) throw new Error('Você já tem um pedido em andamento para este cargo');
  const cp = couponFor(q.body.coupon, gid), price = finalPrice(rc.price, cp), free = price <= 0;
  if (!free) {
    if (!['mp', 'manual'].includes(method)) throw new Error('Método inválido');
    if (method === 'mp' && !(E.MP_ACCESS_TOKEN && db.pay.mp)) throw new Error('Mercado Pago indisponível');
    if (method === 'manual' && !db.pay.manual.on) throw new Error('Pagamento manual indisponível');
  }
  const o = { id: rid8(), t: Date.now(), uid: v.uid, uname: v.name, gid, gname: await gname(gid), roleId: rid, roleName: role.name, price, base: rc.price, coupon: cp ? String(q.body.coupon).trim().toUpperCase() : '', auto: !!rc.auto, method: free ? 'cupom' : method, status: 'pendente' };
  if (cp) cp.used++;
  db.orders.push(o); save();
  if (free) { o.status = 'pago'; if (o.auto) await fulfill(o, 'Loja (cupom)'); return s.json({ orderId: o.id, done: true, status: o.status }); }
  if (method === 'manual') return s.json({ orderId: o.id, manual: db.pay.manual });
  const base = E.PUBLIC_URL || (E.RAILWAY_PUBLIC_DOMAIN ? 'https://' + E.RAILWAY_PUBLIC_DOMAIN : `${q.protocol}://${q.get('host')}`);
  const pref = await rb('https://api.mercadopago.com/checkout/preferences', { method: 'POST', headers: { Authorization: 'Bearer ' + E.MP_ACCESS_TOKEN },
    body: JSON.stringify({ items: [{ title: `${role.name} • ${o.gname}`, quantity: 1, unit_price: o.price, currency_id: 'BRL' }], external_reference: o.id, notification_url: base + '/webhook/mp',
      back_urls: { success: base + '/?pedido=' + o.id, failure: base + '/?pedido=' + o.id, pending: base + '/?pedido=' + o.id }, auto_return: 'approved' }) });
  s.json({ orderId: o.id, url: pref.init_point });
}));
app.post('/webhook/mp', async (q, s) => {
  s.sendStatus(200);
  try {
    const id = q.body?.data?.id || q.query['data.id'] || (q.query.topic === 'payment' && q.query.id);
    if (!id || (q.body?.type && q.body.type !== 'payment')) return;
    const p = await rb('https://api.mercadopago.com/v1/payments/' + id, { headers: { Authorization: 'Bearer ' + E.MP_ACCESS_TOKEN } });
    const o = db.orders.find((x) => x.id === p.external_reference);
    if (p.status === 'approved' && o && o.status === 'pendente' && Number(p.transaction_amount) >= o.price) { o.status = 'pago'; o.mp = String(p.id); save(); if (o.auto) await fulfill(o, 'Loja (automático)'); }
  } catch (e) { console.error('webhook', e.message); }
});

/* solicitações de promoção */
app.post('/api/requests', member, h(async (q, s) => {
  const v = q.v; if (!v?.ok) throw new Error('Verifique sua conta');
  const gid = okGroup(q.body.gid), reason = String(q.body.reason || '').trim();
  if (reason.length < 10) throw new Error('Explique o motivo (mínimo 10 caracteres)');
  if (db.requests.some((r) => r.uid == v.uid && r.gid === gid && r.status === 'pendente')) throw new Error('Você já tem uma solicitação pendente neste grupo');
  const last = db.requests.filter((r) => r.uid == v.uid && r.gid === gid).sort((a, b) => b.t - a.t)[0];
  if (last && Date.now() - last.t < 864e5) throw new Error('Aguarde 24h entre solicitações no mesmo grupo');
  const { cur, n } = await step(gid, v.uid, 1);
  const r = { id: rid8(), t: Date.now(), uid: v.uid, uname: v.name, gid, gname: await gname(gid), from: cur.name, to: n.name, reason: reason.slice(0, 500), status: 'pendente' };
  db.requests.push(r); save(); notify('📨 Nova solicitação de promoção', [['Jogador', `${r.uname} (${r.uid})`], ['Grupo', r.gname], ['De → Para', `${r.from} → ${r.to}`], ['Motivo', r.reason]], 0xe6b800); s.json(r);
}));

/* ---------- admin ---------- */
app.get('/api/admin/player/:uid', admin, h(async (q, s) => {
  const uid = uid_(q.params.uid), [u, av, ug, gs] = await Promise.all([userInfo(uid), headshot(uid), userGroups(uid), groups()]);
  s.json({ id: uid, name: u.name, display: u.displayName, created: u.created, banned: u.isBanned, desc: u.description, avatar: av, medals: db.medals[uid] || [], blocked: db.blocked[uid] || null,
    groups: gs.map((g) => ({ id: g.id, name: g.name, role: ug.find((x) => x.group.id == g.id)?.role.name || null })),
    others: ug.filter((x) => !GIDS.includes(String(x.group.id))).map((x) => ({ name: x.group.name, role: x.role.name })),
    history: db.logs.filter((l) => l.uid == uid && l.type !== 'config').slice(0, 8) });
}));
app.post('/api/admin/rank', admin, h(async (q, s) => {
  const reason = String(q.body.reason || '').trim(); if (!reason) throw new Error('Informe o motivo');
  s.json(await movePlayer({ gid: okGroup(q.body.gid), uid: uid_(q.body.uid), dir: q.body.dir, reason, by: q.admin }));
}));
app.get('/api/admin/cfg', admin, (q, s) => s.json({ open: db.open, groups: db.groups, blocked: db.blocked, pay: db.pay, mpToken: !!E.MP_ACCESS_TOKEN, can: CAN }));
app.get('/api/admin/roles/:gid', admin, h(async (q, s) => {
  const gid = okGroup(q.params.gid);
  s.json((await roles(gid, 0)).filter(sellable).sort((a, b) => b.rank - a.rank).map((r) => ({ id: r.id, name: r.name, rank: r.rank, members: r.memberCount, ...rcfg(gid, r.id) })));
}));
app.put('/api/admin/role', admin, h(async (q, s) => {
  const b = q.body, gid = okGroup(b.gid);
  db.roles[`${gid}:${Number(b.roleId)}`] = { sale: !!b.sale, price: Math.max(0, Number(b.price) || 0), auto: !!b.auto, desc: String(b.desc || '').slice(0, 200), blocked: !!b.blocked, reason: String(b.reason || '').slice(0, 120), min: Math.max(0, Math.min(255, Number(b.min) || 0)) };
  log({ type: 'config', gid, reason: `Cargo ${b.roleId}: venda=${!!b.sale} preço=${Number(b.price) || 0} bloqueado=${!!b.blocked}`, by: q.admin }); s.json({ ok: true });
}));
app.put('/api/admin/store', admin, (q, s) => { if (q.body.gid) db.groups[okGroup(q.body.gid)] = { open: !!q.body.open }; else db.open = !!q.body.open; save(); s.json({ ok: true }); });
app.put('/api/admin/blocked', admin, h(async (q, s) => {
  const id = uid_(q.body.id);
  if (q.body.remove) delete db.blocked[id]; else db.blocked[id] = { reason: String(q.body.reason || '').slice(0, 120), name: (await userInfo(id)).name };
  save(); s.json({ ok: true });
}));
app.put('/api/admin/pay', admin, (q, s) => {
  const b = q.body; db.pay = { mp: !!b.mp, manual: { on: !!b.manual?.on, key: String(b.manual?.key || '').slice(0, 200), info: String(b.manual?.info || '').slice(0, 500) } }; save(); s.json({ ok: true });
});
app.get('/api/admin/orders', admin, (q, s) => s.json([...db.orders].sort((a, b) => b.t - a.t).slice(0, 100)));
app.post('/api/admin/order/:id', admin, h(async (q, s) => {
  const o = db.orders.find((x) => x.id === q.params.id); if (!o) throw new Error('Pedido não encontrado');
  if (['entregue', 'fila'].includes(o.status)) throw new Error('Pedido já entregue/na fila');
  if (q.body.action === 'cancelar') { o.status = 'cancelado'; const c = db.coupons[o.coupon]; if (c && c.used > 0) c.used--; save(); }
  else if (q.body.action === 'entregar') { if (o.status === 'pendente') o.status = 'pago'; await fulfill(o, q.admin); if (o.status === 'erro') throw new Error(o.err); }
  else throw new Error('Ação inválida');
  s.json({ status: o.status });
}));
app.get('/api/admin/queue', admin, (q, s) => s.json([...db.queue].sort((a, b) => a.t - b.t)));
app.post('/api/admin/queue/:id', admin, (q, s) => {
  const it = db.queue.find((x) => x.id === q.params.id); if (!it) return s.status(400).json({ error: 'Item não encontrado' });
  db.queue = db.queue.filter((x) => x !== it); const o = it.src && db.orders.find((x) => x.id === it.src); if (o) o.status = 'entregue'; save(); s.json({ ok: true });
});
app.get('/api/admin/requests', admin, (q, s) => s.json([...db.requests].sort((a, b) => b.t - a.t).slice(0, 100)));
app.post('/api/admin/request/:id', admin, h(async (q, s) => {
  const r = db.requests.find((x) => x.id === q.params.id); if (!r) throw new Error('Solicitação não encontrada');
  if (r.status !== 'pendente') throw new Error('Solicitação já respondida');
  const note = String(q.body.note || '').trim().slice(0, 200);
  if (q.body.action === 'aprovar') { const m = await movePlayer({ gid: r.gid, uid: r.uid, dir: 1, reason: `Solicitação #${r.id} aprovada${note ? ': ' + note : ''}`, by: q.admin }); r.status = 'aprovada'; r.applied = m.applied; }
  else if (q.body.action === 'recusar') { if (!note) throw new Error('Informe o motivo da recusa'); r.status = 'recusada'; }
  else throw new Error('Ação inválida');
  r.note = note; r.by = q.admin; save(); s.json({ status: r.status });
}));
app.get('/api/admin/coupons', admin, (q, s) => s.json(Object.entries(db.coupons).map(([code, c]) => ({ code, ...c }))));
app.put('/api/admin/coupon', admin, (q, s) => {
  const b = q.body, code = String(b.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!code) return s.status(400).json({ error: 'Código inválido' });
  if (b.remove) delete db.coupons[code];
  else {
    const pct = Math.min(100, Math.max(1, Number(b.pct) || 0)), exp = b.exp ? new Date(b.exp + 'T23:59:59').getTime() : null;
    db.coupons[code] = { pct, max: Math.max(0, Number(b.max) || 0), used: db.coupons[code]?.used || 0, exp: exp && !isNaN(exp) ? exp : null, gid: b.gid && GIDS.includes(String(b.gid)) ? String(b.gid) : '', on: b.on !== false };
  }
  save(); s.json({ ok: true });
});
app.post('/api/admin/notice', admin, (q, s) => {
  const title = String(q.body.title || '').trim().slice(0, 80), text = String(q.body.text || '').trim().slice(0, 600);
  if (!title) return s.status(400).json({ error: 'Informe o título' });
  db.notices.unshift({ id: rid8(), t: Date.now(), title, text, by: q.admin }); db.notices.length = Math.min(db.notices.length, 50); save();
  notify('📢 ' + title, [['Comunicado', text]], 0x3d8bff); s.json({ ok: true });
});
app.delete('/api/admin/notice/:id', admin, (q, s) => { db.notices = db.notices.filter((n) => n.id !== q.params.id); save(); s.json({ ok: true }); });
app.post('/api/admin/medal', admin, h(async (q, s) => {
  const uid = uid_(q.body.uid), name = String(q.body.name || '').trim().slice(0, 50); if (!name) throw new Error('Informe o nome da medalha');
  const u = await userInfo(uid), m = { id: rid8(), t: Date.now(), name, emoji: String(q.body.emoji || '🏅').trim().slice(0, 4) || '🏅', reason: String(q.body.reason || '').slice(0, 200), by: q.admin };
  (db.medals[uid] = db.medals[uid] || []).push(m);
  log({ type: 'medal', gid: MAIN, gname: await gname(MAIN), uid, uname: u.name, to: `${m.emoji} ${name}`, reason: m.reason || 'Condecoração', by: q.admin }); s.json(m);
}));
app.delete('/api/admin/medal/:uid/:id', admin, (q, s) => { db.medals[q.params.uid] = (db.medals[q.params.uid] || []).filter((m) => m.id !== q.params.id); save(); s.json({ ok: true }); });
app.get('/api/admin/export.csv', admin, (q, s) => {
  const e = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  s.type('text/csv').attachment('cgex.csv').send('\ufeffdata,tipo,grupo,jogador,id,de,para,motivo,por\n' + db.logs.map((l) => [new Date(l.t).toISOString(), l.type, l.gname, l.uname, l.uid, l.from, l.to, l.reason, l.by].map(e).join(',')).join('\n'));
});
app.get('/api/admin/backup.json', admin, (q, s) => s.type('json').attachment('backup.json').send(JSON.stringify({ ...db, verif: undefined }, null, 1)));
app.get('/api/admin/info', admin, (q, s) => s.json({ admins: ADMINS, main: MAIN, divisions: DIVS.length, can: CAN, mp: !!E.MP_ACCESS_TOKEN, pg: !!pg, volume: !!E.DATA_DIR, discord: !!E.DISCORD_WEBHOOK_URL, counts: { logs: db.logs.length, orders: db.orders.length, verified: Object.values(db.verif).filter((v) => v.ok).length } }));

app.use(express.static(path.join(__dirname, 'public')));
init().then(() => app.listen(PORT, () => console.log('Site no ar na porta ' + PORT))).catch((e) => { console.error('Falha ao iniciar:', e.message); process.exit(1); });
