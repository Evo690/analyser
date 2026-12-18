// Tiny IndexedDB wrapper: stores finished analyses so reviews open instantly next time.
import type { GameAnalysis } from "./analysis";
import type { GameMeta } from "./games";

export interface StoredAnalysis {
  id: string;
  username: string;
  meta: GameMeta;
  analysis: GameAnalysis;
}

const DB_NAME = "prism-chess";
const STORE = "analyses";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("IndexedDB unavailable"));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const s = db.createObjectStore(STORE, { keyPath: "id" });
        s.createIndex("username", "username");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveAnalysis(rec: StoredAnalysis): Promise<void> {
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) {
    console.warn("Could not persist analysis", e);
  }
}

export async function loadAnalyses(username: string): Promise<StoredAnalysis[]> {
  try {
    const db = await open();
    const res = await new Promise<StoredAnalysis[]>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).index("username").getAll(username.toLowerCase());
      req.onsuccess = () => resolve(req.result as StoredAnalysis[]);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return res;
  } catch {
    return [];
  }
}

export async function deleteAnalyses(username: string): Promise<void> {
  try {
    const recs = await loadAnalyses(username);
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      recs.forEach((r) => tx.objectStore(STORE).delete(r.id));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    /* ignore */
  }
}
