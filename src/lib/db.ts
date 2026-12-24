// IndexedDB storage for cached game reviews and user-saved study positions.
import type { GameAnalysis } from "./analysis";
import type { GameMeta } from "./games";

export interface StoredAnalysis {
  id: string;
  username: string;
  meta: GameMeta;
  analysis: GameAnalysis;
}

export interface StudyEntry {
  id: string;
  username: string;
  title: string;
  fen: string;
  createdAt: number;
  gameId?: string;
  ply?: number;
  meta?: GameMeta;
}

const DB_NAME = "prism-chess";
const ANALYSES = "analyses";
const STUDIES = "studies";

/**
 * Storage key for a cached analysis. Includes the owning account so the same
 * game can be analyzed under two different accounts without clobbering each
 * other's review. (Legacy records are keyed by the bare game id.)
 */
export function analysisKey(username: string, gameId: string): string {
  return `${username.toLowerCase()}:${gameId}`;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("IndexedDB unavailable"));
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ANALYSES)) {
        const store = db.createObjectStore(ANALYSES, { keyPath: "id" });
        store.createIndex("username", "username");
      }
      if (!db.objectStoreNames.contains(STUDIES)) {
        const store = db.createObjectStore(STUDIES, { keyPath: "id" });
        store.createIndex("username", "username");
        store.createIndex("createdAt", "createdAt");
      }
    };
    // Never leave the caller hanging: another tab holding an old version can block the upgrade.
    req.onblocked = () => reject(new Error("IndexedDB is blocked by another open tab"));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Collapse legacy (game-id keyed) and current (username:keyed) records of the
 * same game under one account, preferring the current layout.
 */
function dedupeRecords(records: StoredAnalysis[]): StoredAnalysis[] {
  const bySlot = new Map<string, StoredAnalysis>();
  for (const r of records) {
    if (!r?.analysis || !r.meta) continue;
    const gameId = r.analysis.id || r.id;
    const key = `${r.username}|${gameId}`;
    const prev = bySlot.get(key);
    const isComposite = r.id.includes(":");
    const prevIsComposite = prev ? prev.id.includes(":") : false;
    if (!prev || (isComposite && !prevIsComposite)) bySlot.set(key, r);
  }
  return [...bySlot.values()];
}

export async function saveAnalysis(rec: StoredAnalysis): Promise<void> {
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ANALYSES, "readwrite");
      tx.objectStore(ANALYSES).put({ ...rec, username: rec.username.toLowerCase() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) {
    console.warn("Could not persist analysis", e);
  }
}

/** Every stored record for an account, without collapsing legacy duplicates. */
async function loadAnalysesRaw(username: string): Promise<StoredAnalysis[]> {
  try {
    const db = await open();
    const res = await new Promise<StoredAnalysis[]>((resolve, reject) => {
      const tx = db.transaction(ANALYSES, "readonly");
      const req = tx.objectStore(ANALYSES).index("username").getAll(username.toLowerCase());
      req.onsuccess = () => resolve(req.result as StoredAnalysis[]);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return res;
  } catch {
    return [];
  }
}

export async function loadAnalyses(username: string): Promise<StoredAnalysis[]> {
  try {
    const db = await open();
    const res = await new Promise<StoredAnalysis[]>((resolve, reject) => {
      const tx = db.transaction(ANALYSES, "readonly");
      const req = tx.objectStore(ANALYSES).index("username").getAll(username.toLowerCase());
      req.onsuccess = () => resolve(req.result as StoredAnalysis[]);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return dedupeRecords(res);
  } catch {
    return [];
  }
}

export async function loadAllAnalyses(): Promise<StoredAnalysis[]> {
  try {
    const db = await open();
    const res = await new Promise<StoredAnalysis[]>((resolve, reject) => {
    const req = db.transaction(ANALYSES, "readonly").objectStore(ANALYSES).getAll();
    req.onsuccess = () => resolve(req.result as StoredAnalysis[]);
    req.onerror = () => reject(req.error);
  });
    db.close();
    return dedupeRecords(res).sort((a, b) => b.analysis.createdAt - a.analysis.createdAt);
  } catch {
    return [];
  }
}

export async function deleteAnalysis(id: string): Promise<void> {
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ANALYSES, "readwrite");
      tx.objectStore(ANALYSES).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) {
    console.warn("Could not delete analysis", e);
  }
}

export async function deleteAnalyses(username: string): Promise<void> {
  const recs = await loadAnalysesRaw(username);
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ANALYSES, "readwrite");
      recs.forEach((r) => tx.objectStore(ANALYSES).delete(r.id));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) {
    console.warn("Could not clear analyses", e);
  }
}

export async function saveStudy(study: StudyEntry): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STUDIES, "readwrite");
    tx.objectStore(STUDIES).put({ ...study, username: study.username.toLowerCase() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadStudies(): Promise<StudyEntry[]> {
  try {
    const db = await open();
    const res = await new Promise<StudyEntry[]>((resolve, reject) => {
      const req = db.transaction(STUDIES, "readonly").objectStore(STUDIES).getAll();
      req.onsuccess = () => resolve(req.result as StudyEntry[]);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return res.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function deleteStudy(id: string): Promise<void> {
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STUDIES, "readwrite");
      tx.objectStore(STUDIES).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) {
    console.warn("Could not delete study", e);
  }
}
