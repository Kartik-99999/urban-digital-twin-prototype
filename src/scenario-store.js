const DATABASE_NAME = "urban-scenario-prototype";
const DATABASE_VERSION = 1;
const STORE_NAME = "scenarioSets";

function openDatabase() {
  if (!globalThis.indexedDB) return Promise.reject(new Error("This browser does not support local scenario storage."));
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        const store = database.createObjectStore(STORE_NAME, { keyPath: "baselineRunId" });
        store.createIndex("createdAt", "createdAt", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open local scenario storage."));
    request.onblocked = () => reject(new Error("Local scenario storage is being upgraded in another tab. Close older prototype tabs and retry."));
  });
}

export function makeScenarioSetRecord(resultSet, activeScenario = "baseline", createdAt = new Date().toISOString()) {
  if (!resultSet || !resultSet.baseline || !resultSet.baseline.manifest || !resultSet.baseline.output) {
    throw new TypeError("A baseline manifest and output are required to save a scenario set.");
  }
  if (activeScenario !== "baseline" && activeScenario !== "branch") throw new RangeError("Active scenario must be baseline or branch.");
  if (activeScenario === "branch" && !resultSet.branch) throw new RangeError("A branch cannot be active when no branch run exists.");
  return {
    baselineRunId: resultSet.baseline.manifest.runId,
    createdAt,
    activeScenario,
    baseline: resultSet.baseline,
    branch: resultSet.branch || null,
    storage: {
      location: "browser IndexedDB",
      uploaded: false,
      recordsAreSynthetic: true,
    },
  };
}

export async function saveScenarioSet(resultSet, activeScenario = "baseline") {
  const record = makeScenarioSetRecord(resultSet, activeScenario);
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put(record);
    transaction.oncomplete = () => {
      database.close();
      resolve(record);
    };
    transaction.onerror = () => {
      const error = transaction.error || new Error("Could not save this local scenario.");
      database.close();
      reject(error);
    };
    transaction.onabort = () => {
      const error = transaction.error || new Error("The local scenario save was cancelled.");
      database.close();
      reject(error);
    };
  });
}

export async function addImportedScenarioSet(record) {
  if (!record || !record.baseline || !record.baseline.manifest
      || record.baselineRunId !== record.baseline.manifest.runId
      || record.storage?.uploaded !== false || record.storage?.importedFromBundle !== true) {
    throw new TypeError("Only a validated, local scenario bundle can be added to history.");
  }
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).add(record);
    transaction.oncomplete = () => {
      database.close();
      resolve(record);
    };
    transaction.onerror = () => {
      const error = transaction.error?.name === "ConstraintError"
        ? new Error("A saved run with this baseline ID already exists. Delete that entry before importing this bundle.")
        : transaction.error || new Error("Could not add the imported scenario to local history.");
      database.close();
      reject(error);
    };
    transaction.onabort = () => {
      const error = transaction.error || new Error("The imported scenario save was cancelled.");
      database.close();
      reject(error);
    };
  });
}

export async function listScenarioSets() {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME).getAll();
    request.onsuccess = () => {
      database.close();
      resolve(request.result.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    };
    request.onerror = () => {
      const error = request.error || new Error("Could not read local scenario history.");
      database.close();
      reject(error);
    };
  });
}

export async function deleteScenarioSet(baselineRunId) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).delete(baselineRunId);
    transaction.oncomplete = () => {
      database.close();
      resolve(true);
    };
    transaction.onerror = () => {
      const error = transaction.error || new Error("Could not delete the local scenario.");
      database.close();
      reject(error);
    };
    transaction.onabort = () => {
      const error = transaction.error || new Error("The local scenario delete was cancelled.");
      database.close();
      reject(error);
    };
  });
}
