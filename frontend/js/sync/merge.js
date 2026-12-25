/** Three-way merge of profiles changed on both sides: on this device and by the bank sync or another device. */

/** Deep copy of JSON data */
export const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
/** Comparable form: keys sorted so that order doesn’t matter */
export const canonicalJson = v =>
  JSON.stringify(v, (k, x) =>
    isObject(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map(name => [name, x[name]]),
        )
      : x,
  );
export const isEqual = (a, b) => canonicalJson(a) === canonicalJson(b);
/**
 * What only one side changed applies; if both changed the same, mine applies; something is only deleted if the other
 * side did not change it. Objects merge per key, lists per entry (id, stages by from, one-offs and extra repayments by
 * m), all other lists as a whole.
 */
export function mergeProfiles(base, mine, server) {
  if (isEqual(mine, server)) return mine;
  if (isEqual(base, mine)) return server;
  if (isEqual(base, server)) return mine;
  if (mine === undefined) return server;
  if (server === undefined) return mine;
  if (isObject(mine) && isObject(server)) {
    const own = (object, key) => (isObject(object) && Object.hasOwn(object, key) ? object[key] : undefined);
    const merged = {};
    new Set(Object.keys(server).concat(Object.keys(mine))).forEach(key => {
      const value = mergeProfiles(own(base, key), own(mine, key), own(server, key));
      if (value !== undefined) merged[key] = value;
    });
    return merged;
  }
  if (Array.isArray(mine) && Array.isArray(server)) {
    const all = mine.concat(server, Array.isArray(base) ? base : []);
    const idField = ['id', 'from', 'm'].find(field => all.every(x => isObject(x) && typeof x[field] === 'string'));
    if (idField) return mergeLists(Array.isArray(base) ? base : [], mine, server, idField);
  }
  return mine;
}
function mergeLists(base, mine, server, idField) {
  const byId = list => new Map(list.map(x => [x[idField], x]));
  const inBase = byId(base);
  const inMine = byId(mine);
  const inServer = byId(server);
  const merged = [...new Set([...inServer.keys(), ...inMine.keys()])]
    .map(id => mergeProfiles(inBase.get(id), inMine.get(id), inServer.get(id)))
    .filter(x => x !== undefined);
  if (idField !== 'id') return merged.sort((a, b) => a[idField].localeCompare(b[idField]));
  // The same transfer for a transaction, newly created on both sides (two devices confirm the same suggestion):
  // only once, the server’s stays
  const transferKey = x => (x.txId ? `${x.k} ${x.txId} ${x.pot}` : null);
  const newOnServer = new Set(server.filter(x => !inBase.has(x.id)).map(transferKey));
  return merged.filter(
    x => inBase.has(x.id) || inServer.has(x.id) || !transferKey(x) || !newOnServer.has(transferKey(x)),
  );
}
