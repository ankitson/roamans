// doom3-page/src/opfsCache.ts
var META_FILE = ".bfg_meta.json", OPFS_PERM_DIR = "permanent", OPFS_MAP_CACHE_DIR = "map-cache", ASSET_CACHE_LOCK_NAME = "doom3-bfg-asset-cache-v1";
async function withAssetCacheLock(mode, callback, ifAvailable = !1) {
  if (typeof navigator > "u" || !navigator.locks)
    throw new Error("Cross-tab asset cache locking is unavailable in this browser.");
  return await navigator.locks.request(
    ASSET_CACHE_LOCK_NAME,
    { mode, ...ifAvailable ? { ifAvailable: !0 } : {} },
    async (lock) => {
      if (!lock)
        throw new Error("Asset cache is currently in use by another tab. Close other game tabs and retry.");
      return await callback();
    }
  );
}
async function getOpfsRoot() {
  if (typeof navigator > "u" || !navigator.storage || !navigator.storage.getDirectory)
    throw new Error("Origin Private File System (OPFS) is not supported in this browser.");
  return await navigator.storage.getDirectory();
}
async function getOpfsSubdir(root2, dirName, create = !0) {
  return await root2.getDirectoryHandle(dirName, { create });
}
async function readStoredMeta(dir) {
  try {
    let text = await (await (await dir.getFileHandle(META_FILE)).getFile()).text();
    return JSON.parse(text);
  } catch {
    return null;
  }
}
async function writeStoredMeta(dir, meta) {
  let writable = await (await dir.getFileHandle(META_FILE, { create: !0 })).createWritable();
  await writable.write(JSON.stringify(meta)), await writable.close();
}
async function verifyOpfsFileExistsAndSize(root2, relativePath, expectedSize) {
  let parts = relativePath.split("/").filter(Boolean), filename = parts.pop();
  if (!filename) return !1;
  let current = root2;
  for (let part of parts)
    try {
      current = await current.getDirectoryHandle(part);
    } catch {
      return !1;
    }
  try {
    return (await (await current.getFileHandle(filename)).getFile()).size === expectedSize;
  } catch {
    return !1;
  }
}
async function ensureOpfsParentDirectories(root2, relativePath) {
  let parts = relativePath.split("/").filter(Boolean), filename = parts.pop();
  if (!filename)
    throw new Error(`Invalid file path: ${relativePath}`);
  let current = root2;
  for (let part of parts)
    current = await current.getDirectoryHandle(part, { create: !0 });
  return { dirHandle: current, filename };
}
async function streamFileToOpfs(root2, relativePath, url, onChunk, signal, expectedSize) {
  let resp = await fetch(url, { ...signal ? { signal } : {}, cache: "no-store" });
  if (!resp.ok)
    throw new Error(`Failed to download ${relativePath}: ${resp.status} ${resp.statusText}`);
  if (!resp.body)
    throw new Error(`Download body empty for ${relativePath}`);
  let { dirHandle, filename } = await ensureOpfsParentDirectories(root2, relativePath), hadExistingFile = !1;
  try {
    await dirHandle.getFileHandle(filename), hadExistingFile = !0;
  } catch {
  }
  let fileHandle = await dirHandle.getFileHandle(filename, { create: !0 });
  if (hadExistingFile)
    try {
      await fileHandle.getFile();
    } catch {
      hadExistingFile = !1;
    }
  let writable = await fileHandle.createWritable(), reader = resp.body.getReader(), completed = !1, totalBytes = 0, writeBuffer = new Uint8Array(1024 * 1024), bufferedBytes = 0, flush = async () => {
    bufferedBytes && (await writable.write(writeBuffer.subarray(0, bufferedBytes)), onChunk?.(bufferedBytes), bufferedBytes = 0);
  };
  try {
    for (; ; ) {
      let { done, value } = await reader.read();
      if (done) break;
      if (value) {
        if (expectedSize !== void 0 && value.byteLength > expectedSize - totalBytes)
          throw new Error(`Download exceeded expected size for ${relativePath}`);
        let offset = 0;
        for (; offset < value.byteLength; ) {
          let count = Math.min(writeBuffer.byteLength - bufferedBytes, value.byteLength - offset);
          writeBuffer.set(value.subarray(offset, offset + count), bufferedBytes), bufferedBytes += count, offset += count, bufferedBytes === writeBuffer.byteLength && await flush();
        }
        totalBytes += value.byteLength;
      }
    }
    if (expectedSize !== void 0 && totalBytes !== expectedSize)
      throw new Error(`Download size mismatch for ${relativePath}: ${totalBytes}/${expectedSize} bytes`);
    await flush(), await writable.close(), completed = !0;
  } finally {
    if (!completed) {
      try {
        await reader.cancel();
      } catch {
      }
      try {
        await writable.abort();
      } catch {
      }
      if (!hadExistingFile)
        try {
          await deleteOpfsFile(root2, relativePath);
        } catch {
        }
    }
  }
}
async function deleteOpfsFile(root2, relativePath) {
  let parts = relativePath.split("/").filter(Boolean), filename = parts.pop();
  if (!filename) return;
  let stack = [], current = root2;
  for (let part of parts)
    try {
      let next = await current.getDirectoryHandle(part);
      stack.push({ handle: current, name: part }), current = next;
    } catch {
      return;
    }
  try {
    await current.removeEntry(filename);
  } catch {
  }
  for (; stack.length > 0; ) {
    let { handle: parentHandle, name: childName } = stack.pop();
    try {
      let childHandle = await parentHandle.getDirectoryHandle(childName), isEmpty = !0;
      for await (let _entry of childHandle.entries()) {
        isEmpty = !1;
        break;
      }
      if (isEmpty)
        await parentHandle.removeEntry(childName);
      else
        break;
    } catch {
      break;
    }
  }
}
async function collectOpfsFiles(dirHandle, prefix = "", allowedPaths) {
  let results = [];
  for await (let [name, handle] of dirHandle.entries()) {
    if (name === META_FILE)
      continue;
    let currentPath = prefix ? `${prefix}/${name}` : name;
    if (handle.kind === "file") {
      if (allowedPaths && !allowedPaths.has(currentPath))
        continue;
      let file = await handle.getFile();
      Object.defineProperty(file, "relativePath", {
        value: currentPath,
        writable: !0,
        enumerable: !0,
        configurable: !0
      }), results.push({
        file,
        relativePath: currentPath
      });
    } else if (handle.kind === "directory") {
      let subFiles = await collectOpfsFiles(handle, currentPath, allowedPaths);
      results.push(...subFiles);
    }
  }
  return results;
}

// doom3-page/src/assetPolicy.ts
var MAP_ARCHIVE_PATH = /^(?:base|d3xp|d3le)\/maps\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.resources$/i;
function mapEntriesFromManifest(manifest2) {
  if (!manifest2 || !Array.isArray(manifest2.files))
    throw new Error("The asset manifest does not contain a files array.");
  let seen = /* @__PURE__ */ new Set();
  return manifest2.files.filter((entry) => {
    let path = entry.path.replace(/\\/g, "/");
    if (!MAP_ARCHIVE_PATH.test(path)) return !1;
    if (!Number.isSafeInteger(entry.size) || entry.size <= 0 || !entry.etag)
      throw new Error(`Invalid map archive manifest entry: ${entry.path}`);
    let key = path.toLowerCase();
    if (seen.has(key)) throw new Error(`Duplicate map archive path in manifest: ${entry.path}`);
    return seen.add(key), !0;
  });
}
function throwIfAborted(signal) {
  if (signal?.aborted)
    throw signal.reason instanceof Error ? signal.reason : new DOMException("Asset cache operation aborted.", "AbortError");
}
async function cacheAllMapArchives(options) {
  let entries = mapEntriesFromManifest(options.manifest), root2 = await getOpfsRoot(), mapCacheRoot = await getOpfsSubdir(root2, OPFS_MAP_CACHE_DIR, !0);
  return await withAssetCacheLock("exclusive", async () => {
    throwIfAborted(options.signal);
    let storedMeta = await readStoredMeta(mapCacheRoot) ?? {
      manifestEtag: options.manifest.manifestEtag ?? "",
      files: {}
    }, missing = [], totalBytes = 0;
    for (let entry of entries) {
      totalBytes += entry.size;
      let existing = storedMeta.files[entry.path];
      (!existing || existing.etag !== entry.etag || existing.size !== entry.size || !await fileMatches(mapCacheRoot, entry.path, entry.size)) && missing.push(entry);
    }
    if (missing.length > 0 && navigator.storage?.estimate) {
      let estimate = await navigator.storage.estimate(), quota = estimate.quota ?? 0, usage = estimate.usage ?? 0, neededBytes = missing.reduce((sum, entry) => sum + entry.size, 0);
      if (quota > 0 && quota - usage < neededBytes)
        throw new Error(`Insufficient browser storage for full map cache: need ${neededBytes} additional bytes.`);
    }
    let completedFiles = entries.length - missing.length, downloadedBytes = 0, nextIndex = 0, metadataQueue = Promise.resolve(), report = (currentPath = "") => options.onProgress?.({
      completedFiles,
      totalFiles: entries.length,
      downloadedBytes,
      totalBytes: missing.reduce((sum, entry) => sum + entry.size, 0),
      currentPath
    }), persistEntry = (entry) => (storedMeta.files[entry.path] = { etag: entry.etag, size: entry.size }, storedMeta.manifestEtag = options.manifest.manifestEtag ?? storedMeta.manifestEtag, metadataQueue = metadataQueue.then(() => writeStoredMeta(mapCacheRoot, storedMeta)), metadataQueue), downloadWorker = async () => {
      for (; ; ) {
        throwIfAborted(options.signal);
        let index = nextIndex++;
        if (index >= missing.length) return;
        let entry = missing[index];
        report(entry.path);
        let attemptBytes = 0;
        for (let attempt = 1; ; attempt++) {
          attemptBytes = 0;
          try {
            await streamFileToOpfs(
              mapCacheRoot,
              entry.path,
              `${options.fileUrl}?path=${encodeURIComponent(entry.path)}`,
              (count) => {
                downloadedBytes += count, attemptBytes += count, report(entry.path);
              },
              options.signal,
              entry.size
            ), await persistEntry(entry), completedFiles++, report(entry.path);
            break;
          } catch (error) {
            if (downloadedBytes -= attemptBytes, report(entry.path), attempt >= 3 || options.signal?.aborted) throw error;
            await new Promise((resolve) => window.setTimeout(resolve, 250 * attempt));
          }
        }
      }
    }, workers = Array.from({ length: Math.min(3, missing.length) }, () => downloadWorker()), results = await Promise.allSettled(workers);
    await metadataQueue;
    let failure = results.find((result) => result.status === "rejected");
    if (failure?.status === "rejected") throw failure.reason;
    return throwIfAborted(options.signal), report(), {
      cachedFiles: entries.length,
      cachedBytes: totalBytes,
      totalFiles: entries.length,
      totalBytes
    };
  });
}
async function fileMatches(root2, path, expectedSize) {
  let parts = path.split("/"), filename = parts.pop();
  if (!filename) return !1;
  let current = root2;
  for (let part of parts)
    try {
      current = await current.getDirectoryHandle(part);
    } catch {
      return !1;
    }
  try {
    return (await (await current.getFileHandle(filename)).getFile()).size === expectedSize;
  } catch {
    return !1;
  }
}
async function clearAssetCache() {
  let root2 = await getOpfsRoot();
  return await withAssetCacheLock("exclusive", async () => {
    let removedDirectories = [];
    for (let name of [OPFS_PERM_DIR, OPFS_MAP_CACHE_DIR])
      try {
        await root2.removeEntry(name, { recursive: !0 }), removedDirectories.push(name);
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
      }
    return { removedDirectories };
  }, !0);
}

// doom3-page/src/focusAudio.ts
function createFocusAudioPolicy(enabled2, focused) {
  let states = /* @__PURE__ */ new Map(), reconcile = (context) => {
    let state = states.get(context);
    state && (state.dirty = !0, !state.pending && (state.pending = !0, (async () => {
      for (; state.dirty && context.state !== "closed"; ) {
        state.dirty = !1;
        let pause = enabled2() && !focused();
        try {
          pause && context.state === "running" ? (state.owned = !0, await context.suspend()) : !pause && state.owned && context.state === "suspended" ? (await context.resume(), state.owned = !1) : !pause && context.state === "running" && (state.owned = !1);
        } catch {
          break;
        }
      }
    })().finally(() => {
      state.pending = !1, context.state === "closed" && states.delete(context);
    })));
  };
  return {
    register(context) {
      states.has(context) || (states.set(context, { owned: !1, pending: !1, dirty: !1 }), context.addEventListener("statechange", () => reconcile(context)), reconcile(context));
    },
    sync() {
      for (let context of states.keys()) reconcile(context);
    }
  };
}

// doom3-page/src/offlinePolicy.ts
var policyKey = "doom3-offline-playback-allowed-v1", allowed = !0;
try {
  allowed = localStorage.getItem(policyKey) !== "false";
} catch {
}
function setOfflinePlaybackAllowed(value) {
  allowed = value;
  try {
    localStorage.setItem(policyKey, String(value));
  } catch {
  }
}
function assertOfflinePlaybackAllowed() {
  if (!allowed) throw new Error("Offline playback is disabled by this server. Connect to the server and reload to play.");
}

// doom3-page/src/browserMenuState.ts
var numberKeys = "accountBusy aspect audioOutput audioOutputCount audioOutputSupported audioSplitSupported browserSync cacheMode developerMenu enableConsole frameRateCap frameRateCount fullscreen mpCanReconnect mpCoopCampaignPicker mpCoopConnecting mpCoopDevPicker mpCoopSavePicker mpErrorCode mpHostLoading mpHostPeerId mpInRoom mpIsHost mpLobbyCount mpPeerId mpPrivate mpRevision mpRoomKind mpRoomLives mpRoomMax mpRoomPlayers mpScanning mpStarted mpStatus nativeNoticeCount nativeNoticeMainMenuOnly offline pauseAudioUnfocused persistSaves resolutionCount resolutionIndex skipIntro startupFrameRateCap".split(" "), textKeys = "accountStatus aspectName audioOutputName connectionStatus mpError mpErrorMessage mpPrivateCode mpReconnectName mpRoomId mpRoomKind mpRoomMap mpRoomMode mpRoomName nativeNoticeText profileEmail profileName rendererName resolutionName statusMessage storageSummary".split(" "), previous = "";
function publishBrowserMenuState(shared, bridge2) {
  let numbers = {}, texts = {};
  for (let key of numberKeys) numbers[key] = Number(bridge2.getNumber(key)) || 0;
  for (let i = 0; i < 10; ++i) numbers[`frameRateValue${i}`] = bridge2.getNumber(`frameRateValue${i}`);
  for (let key of textKeys) texts[key] = bridge2.getText(key);
  for (let i = 0; i < Math.min(128, numbers.mpLobbyCount); ++i)
    for (let field of ["Name", "Id", "Occupancy"]) {
      let key = `mpLobby${field}${i}`;
      texts[key] = bridge2.getText(key);
    }
  for (let i = 0; i < 8; ++i) texts[`mpRoster${i}`] = bridge2.getText(`mpRoster${i}`);
  let json = JSON.stringify({ numbers, texts });
  if (json === previous && Atomics.load(shared, 9) !== 0) return;
  let bytes = new TextEncoder().encode(json);
  bytes.byteLength > 65536 || shared.length < 16396 || (Atomics.add(shared, 9, 1), new Uint8Array(shared.buffer, shared.byteOffset + 48, bytes.length).set(bytes), Atomics.store(shared, 10, bytes.length), Atomics.add(shared, 9, 1), previous = json);
}

// doom3-page/src/multiplayerClient.ts
var ROUTE = "/__multiplayer";
var emptyState = () => ({
  status: "disconnected",
  peerId: null,
  lobbies: [],
  lobby: null,
  roster: [],
  privateCode: null,
  error: null,
  errorDetail: null,
  started: !1,
  listing: !1
});
function isRecord(value) {
  return typeof value == "object" && value !== null && !Array.isArray(value);
}
function isPeerId(value) {
  return Number.isInteger(value) && Number(value) > 0 && Number(value) <= 4294967295;
}
function isLobby(value) {
  if (!isRecord(value)) return !1;
  let validMode = value.kind === "coop" ? value.mode === "coop" : value.kind === "versus" && typeof value.mode == "string" && ["deathmatch", "tourney", "team_deathmatch", "lastman", "ctf"].includes(value.mode);
  return typeof value.id == "string" && value.id.length > 0 && value.id.length <= 64 && typeof value.name == "string" && value.name.length > 0 && value.name.length <= 48 && (value.kind === "versus" || value.kind === "coop") && Number.isInteger(value.players) && Number(value.players) >= 1 && Number(value.players) <= 8 && Number.isInteger(value.maxPlayers) && Number(value.maxPlayers) >= 2 && Number(value.maxPlayers) <= 8 && Number(value.players) <= Number(value.maxPlayers) && (value.kind !== "coop" || value.maxPlayers === 2) && validMode && typeof value.private == "boolean" && isPeerId(value.hostPeerId) && typeof value.started == "boolean" && (value.coopLives === void 0 || value.kind === "coop" && Number.isInteger(value.coopLives) && Number(value.coopLives) >= 1 && Number(value.coopLives) <= 10) && (value.hostLoading === void 0 || value.kind === "coop" && typeof value.hostLoading == "boolean") && (value.friendlyFire === void 0 || value.kind === "coop" && typeof value.friendlyFire == "boolean") && (value.map === void 0 || typeof value.map == "string" && /^[a-z0-9_]{1,64}$/i.test(value.map));
}
function isRoster(value) {
  return Array.isArray(value) && value.length <= 8 && value.every((peer) => isRecord(peer) && isPeerId(peer.peerId) && typeof peer.name == "string" && peer.name.length > 0 && peer.name.length <= 48);
}
function isLobbyList(value) {
  return Array.isArray(value) && value.length <= 128 && value.every(isLobby);
}
function controlBytes(value) {
  return new TextEncoder().encode(value).byteLength;
}
var MultiplayerClient = class {
  currentState = emptyState();
  socket = null;
  connectPromise = null;
  resolveConnect = null;
  rejectConnect = null;
  pendingPeerId = null;
  transportVersion = 1;
  packetQueue = [];
  queuedPacketBytes = 0;
  packetCounter = null;
  disposed = !1;
  lastOperation = "";
  // Set once a match has started and kept across an unexpected transport loss so
  // the multiplayer page can offer "Reconnect to game".
  resumable = null;
  resumeConfirmed = !1;
  resumingGame = !1;
  listingTimer;
  connectTimer;
  onChange;
  constructor(onChange = () => {
  }) {
    this.onChange = onChange;
  }
  get state() {
    return this.currentState;
  }
  setPacketCounter(counter) {
    this.packetCounter = counter.length >= 9 ? counter : null, this.publishPacketCount();
  }
  publishPacketCount() {
    this.packetCounter && Atomics.store(this.packetCounter, 8, this.packetQueue.length);
  }
  get resumableGame() {
    return this.resumable;
  }
  get canReconnect() {
    return this.resumeConfirmed && this.resumable !== null && this.currentState.lobby === null && this.resumable.hostPeerId !== this.resumable.peerId;
  }
  clearResumableGame() {
    this.resumable = null, this.resumeConfirmed = !1;
  }
  validateResumable() {
    return this.resumable !== null && this.sendControl({ type: "probe", lobbyId: this.resumable.lobbyId });
  }
  setHostLoading(loading) {
    return this.sendControl({ type: "loading", loading });
  }
  // Rejoin the match captured by rememberResumable(). Unlike join() this keeps
  // the snapshot, so a failed retry can still be attempted again.
  reconnect() {
    if (!this.canReconnect || !this.resumable) return !1;
    let sent = this.sendControl({ type: "join", lobbyId: this.resumable.lobbyId });
    return sent && (this.lastOperation = "join", this.resumingGame = !0), sent;
  }
  rememberResumable() {
    let lobby = this.currentState.lobby, peerId = this.currentState.peerId;
    !lobby || !lobby.started || peerId === null || lobby.hostPeerId === peerId || (this.resumable = {
      lobbyId: lobby.id,
      kind: lobby.kind,
      name: lobby.name,
      map: lobby.map ?? "",
      mode: lobby.mode,
      hostPeerId: lobby.hostPeerId,
      peerId
    });
  }
  connect() {
    if (this.disposed) return Promise.reject(new Error("Multiplayer client has been disposed"));
    if (this.currentState.status === "connected") return Promise.resolve();
    if (this.connectPromise) return this.connectPromise;
    this.pendingPeerId = null, this.transportVersion = 1, this.update({ ...emptyState(), status: "connecting" });
    let promise = new Promise((resolve, reject) => {
      this.resolveConnect = resolve, this.rejectConnect = reject;
    });
    this.connectPromise = promise;
    try {
      let scheme = location.protocol === "https:" ? "wss:" : "ws:", socket = new WebSocket(`${scheme}//${location.host}${ROUTE}`);
      socket.binaryType = "arraybuffer", this.socket = socket, this.connectTimer = setTimeout(() => {
        this.socket !== socket || this.currentState.status !== "connecting" || (this.rejectPendingConnect(new Error("Multiplayer connection timed out. Please try again.")), this.disconnect(), this.update({ error: "CONNECTION_TIMEOUT", errorDetail: "Multiplayer connection timed out. Please try again." }));
      }, 8e3), socket.onmessage = (event) => {
        this.socket === socket && this.handleMessage(event.data);
      }, socket.onerror = () => {
        if (this.socket !== socket) return;
        let error = new Error("Multiplayer connection failed");
        this.update({ error: error.message }), this.rejectPendingConnect(error);
        try {
          socket.close();
        } catch {
        }
      }, socket.onclose = () => {
        if (this.socket !== socket) return;
        this.socket = null, this.resumeConfirmed = !1, this.lastOperation = "", this.clearListingTimeout();
        let wasConnecting = this.currentState.status === "connecting";
        this.update({
          status: "disconnected",
          peerId: null,
          lobby: null,
          roster: [],
          privateCode: null,
          started: !1,
          listing: !1,
          error: null,
          errorDetail: null
        }), this.pendingPeerId = null, this.transportVersion = 1, this.clearPacketQueue(), wasConnecting && this.rejectPendingConnect(new Error("Multiplayer connection closed before welcome")), this.connectPromise = null;
      };
    } catch (error) {
      this.update({ status: "disconnected", error: error instanceof Error ? error.message : "Multiplayer connection failed" }), this.rejectPendingConnect(error instanceof Error ? error : new Error("Multiplayer connection failed")), this.connectPromise = null;
    }
    return promise;
  }
  list(kind) {
    if (kind !== void 0 && kind !== "versus" && kind !== "coop")
      return this.invalidRequest("Lobby kind must be versus or coop.");
    let sent = this.sendControl(kind === void 0 ? { type: "list" } : { type: "list", kind });
    return this.update({ listing: sent }), this.armListingTimeout(), sent;
  }
  // A slow link can leave the room list request unanswered for a long time.
  // The menu must not keep showing "Scanning rooms..." (or stay on a spinner)
  // waiting for it, so drop the flag locally and let the player retry.
  armListingTimeout() {
    if (this.listingTimer !== void 0 && clearTimeout(this.listingTimer), !this.currentState.listing) {
      this.listingTimer = void 0;
      return;
    }
    this.listingTimer = setTimeout(() => {
      this.listingTimer = void 0, this.currentState.listing && this.update({ listing: !1, error: "LIST_TIMEOUT", errorDetail: "The room list took too long to arrive. Press Refresh to try again." });
    }, 6e3);
  }
  clearListingTimeout() {
    this.listingTimer !== void 0 && clearTimeout(this.listingTimer), this.listingTimer = void 0;
  }
  create(request2) {
    return request2.friendlyFire !== void 0 && (request2.kind !== "coop" || typeof request2.friendlyFire != "boolean") ? this.invalidRequest("Friendly Fire must be a co-op boolean setting.") : this.validName(request2.name) ? request2.kind !== "versus" && request2.kind !== "coop" ? this.invalidRequest("Lobby kind must be versus or coop.") : typeof request2.private != "boolean" ? this.invalidRequest("Privacy must be public or private.") : !Number.isInteger(request2.maxPlayers) || request2.maxPlayers < 2 || request2.maxPlayers > (request2.kind === "coop" ? 2 : 8) ? this.invalidRequest(request2.kind === "coop" ? "Co-op lobbies must have exactly two player slots." : "Versus lobbies must have 2\u20138 player slots.") : (request2.kind === "coop" ? request2.mode !== "coop" : !["deathmatch", "tourney", "team_deathmatch", "lastman", "ctf"].includes(request2.mode)) ? this.invalidRequest(request2.kind === "coop" ? "Co-op mode must be coop." : "Choose a supported versus mode.") : request2.coopLives !== void 0 && (request2.kind !== "coop" || !Number.isInteger(request2.coopLives) || request2.coopLives < 1 || request2.coopLives > 10) ? this.invalidRequest("Co-op lives must be an integer from 1 to 10.") : request2.map !== void 0 && (typeof request2.map != "string" || !/^[a-z0-9_]{1,64}$/i.test(request2.map)) ? this.invalidRequest("Map must be a basename using letters, numbers, and underscores.") : (this.resumable = null, this.sendControl({ type: "create", ...request2 })) : this.invalidRequest("Lobby name must be 1\u201348 characters and contain no control characters.");
  }
  join(request2) {
    let hasLobbyId = typeof request2.lobbyId == "string" && request2.lobbyId.length > 0 && request2.lobbyId.length <= 64, hasCode = typeof request2.code == "string" && request2.code.length > 0 && request2.code.length <= 64;
    return hasLobbyId === hasCode ? this.invalidRequest("Join requires exactly one lobby ID or private code.") : request2.lobbyId !== void 0 && !hasLobbyId ? this.invalidRequest("Lobby ID must be 1\u201364 characters.") : request2.code !== void 0 && !hasCode ? this.invalidRequest("Private code must be 1\u201364 characters.") : request2.name !== void 0 && !this.validName(request2.name) ? this.invalidRequest("Player name must be 1\u201348 characters and contain no control characters.") : (this.resumable = null, this.sendControl({
      type: "join",
      ...hasLobbyId ? { lobbyId: request2.lobbyId } : { code: request2.code },
      ...request2.name === void 0 ? {} : { name: request2.name.trim() }
    }));
  }
  privacy(isPrivate) {
    return typeof isPrivate == "boolean" && this.sendControl({ type: "privacy", private: isPrivate });
  }
  start() {
    return this.sendControl({ type: "start" });
  }
  leave() {
    let sent = this.sendControl({ type: "leave" });
    return this.clearRoomState(), this.clearPacketQueue(), sent;
  }
  disconnect() {
    this.resumeConfirmed = !1;
    let socket = this.socket;
    if (this.socket = null, this.lastOperation = "", this.clearListingTimeout(), this.pendingPeerId = null, this.transportVersion = 1, this.rejectPendingConnect(new Error("Multiplayer connection disconnected")), socket) {
      socket.onmessage = null, socket.onerror = null, socket.onclose = null;
      try {
        socket.close();
      } catch {
      }
    }
    this.clearPacketQueue(), this.update({ ...emptyState() });
  }
  sendPacket(peerId, destinationPort, sourcePort, data) {
    let socket = this.socket;
    if (!this.hasValidRoom() || !socket || socket.readyState !== WebSocket.OPEN || !Number.isInteger(peerId) || peerId < 0 || peerId > 4294967295 || !Number.isInteger(destinationPort) || destinationPort <= 0 || destinationPort > 65535 || !Number.isInteger(sourcePort) || sourcePort <= 0 || sourcePort > 65535 || !(data instanceof Uint8Array) || data.byteLength > 1200) return !1;
    let headerBytes = this.transportVersion === 2 ? 8 : 6, envelope = new Uint8Array(headerBytes + data.byteLength), view = new DataView(envelope.buffer);
    if (view.setUint32(0, peerId, !0), view.setUint16(4, destinationPort, !0), headerBytes === 8 && view.setUint16(6, sourcePort, !0), envelope.set(data, headerBytes), socket.bufferedAmount + envelope.byteLength > 1048576) return !1;
    try {
      return socket.send(envelope), !0;
    } catch {
      return !1;
    }
  }
  receivePacket(port, maxBytes) {
    if (!Number.isInteger(port) || port < 0 || port > 65535 || !Number.isInteger(maxBytes) || maxBytes < 0) return null;
    for (let i = this.packetQueue.length - 1; i >= 0; i -= 1)
      this.packetQueue[i].port !== port && (this.queuedPacketBytes -= this.packetQueue[i].data.byteLength, this.packetQueue.splice(i, 1));
    let index = this.packetQueue.findIndex((packet2) => packet2.port === port && packet2.data.byteLength <= maxBytes);
    if (index < 0)
      return this.publishPacketCount(), null;
    let [packet] = this.packetQueue.splice(index, 1);
    return this.queuedPacketBytes -= packet.data.byteLength, this.publishPacketCount(), packet;
  }
  clearError() {
    this.lastOperation = "", this.update({ error: null, errorDetail: null });
  }
  dispose() {
    this.disposed || (this.disposed = !0, this.disconnect());
  }
  handleMessage(data) {
    if (typeof data == "string") {
      if (controlBytes(data) > 65536) {
        this.update({ error: "BAD_RESPONSE" });
        return;
      }
      let message;
      try {
        message = JSON.parse(data);
      } catch {
        this.update({ error: "BAD_RESPONSE" });
        return;
      }
      if (!isRecord(message) || typeof message.type != "string") {
        this.update({ error: "BAD_RESPONSE" });
        return;
      }
      this.handleControl(message);
      return;
    }
    let bytes = this.asBytes(data);
    bytes && this.handlePacket(bytes);
  }
  handleControl(message) {
    switch (message.type) {
      case "welcome":
        if (this.currentState.status !== "connecting" || !isPeerId(message.peerId)) {
          this.update({ error: "BAD_RESPONSE" });
          return;
        }
        this.pendingPeerId = message.peerId, this.lastOperation = "transport";
        try {
          this.socket?.send(JSON.stringify({ type: "transport", version: 2, gameProtocol: 6 }));
        } catch {
          this.completeConnect(1);
        }
        return;
      case "transport":
        if (this.currentState.status !== "connecting" || this.pendingPeerId === null || message.version !== 2) {
          this.update({ error: "BAD_RESPONSE" });
          return;
        }
        this.completeConnect(2);
        return;
      case "lobbies":
        if (!isLobbyList(message.lobbies)) {
          this.update({ error: "BAD_RESPONSE" });
          return;
        }
        this.clearListingTimeout(), this.update({ lobbies: message.lobbies.filter((lobby) => !lobby.private), listing: !1, error: null, errorDetail: null });
        return;
      case "probe":
        if (typeof message.lobbyId != "string" || typeof message.available != "boolean") {
          this.update({ error: "BAD_RESPONSE" });
          return;
        }
        this.resumable?.lobbyId === message.lobbyId && (this.resumeConfirmed = message.available, message.available || (this.resumable = null), this.update({}));
        return;
      case "joined":
        if (!isLobby(message.lobby) || !isPeerId(message.peerId) || message.code !== void 0 && (typeof message.code != "string" || message.code.length > 64)) {
          this.update({ error: "BAD_RESPONSE" });
          return;
        }
        this.update({
          lobby: message.lobby,
          peerId: message.peerId,
          roster: [],
          privateCode: typeof message.code == "string" ? message.code : null,
          started: message.lobby.started,
          error: null,
          errorDetail: null
        }), this.resumingGame = !1;
        return;
      case "roster":
        if (!isLobby(message.lobby) || !isRoster(message.roster) || message.roster.length !== message.lobby.players || message.roster.length > message.lobby.maxPlayers) {
          this.update({ error: "BAD_RESPONSE" });
          return;
        }
        this.currentState.lobby?.id === message.lobby.id && this.update({ lobby: message.lobby, roster: message.roster, started: message.lobby.started, error: null, errorDetail: null });
        return;
      case "privacy":
        if (!isLobby(message.lobby) || message.code !== void 0 && (typeof message.code != "string" || message.code.length > 64)) {
          this.update({ error: "BAD_RESPONSE" });
          return;
        }
        if (this.currentState.lobby?.id !== message.lobby.id) return;
        this.update({
          lobby: message.lobby,
          privateCode: typeof message.code == "string" ? message.code : null,
          started: message.lobby.started,
          error: null
        });
        return;
      case "started":
        if (!isLobby(message.lobby) || !message.lobby.started) {
          this.update({ error: "BAD_RESPONSE" });
          return;
        }
        if (this.currentState.lobby?.id !== message.lobby.id) return;
        this.update({ lobby: message.lobby, started: !0, error: null });
        return;
      case "left":
        this.clearRoomState(), this.clearPacketQueue();
        return;
      case "closed":
        if (typeof message.lobbyId != "string" || message.lobbyId.length > 64 || typeof message.reason != "string" || message.reason.length > 64) {
          this.update({ error: "BAD_RESPONSE" });
          return;
        }
        this.resumable?.lobbyId === message.lobbyId && (this.resumable = null, this.resumeConfirmed = !1, this.resumingGame = !1), this.currentState.lobby?.id === message.lobbyId && (this.clearRoomState(), this.clearPacketQueue()), this.update({ lobbies: this.currentState.lobbies.filter((lobby) => lobby.id !== message.lobbyId), error: message.reason });
        return;
      case "error":
        {
          let code = typeof message.code == "string" && /^[A-Z0-9_]{1,64}$/.test(message.code) ? message.code : "BAD_RESPONSE";
          if (this.currentState.status === "connecting" && this.pendingPeerId !== null && this.lastOperation === "transport" && code === "BAD_REQUEST") {
            this.completeConnect(1);
            return;
          }
          let detail = typeof message.detail == "string" ? message.detail.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 160) : "";
          this.resumingGame && code !== "BAD_REQUEST" && (this.resumable = null), this.resumingGame = !1, this.update({ error: code, errorDetail: detail || this.describeServerError(code) });
        }
        return;
      default:
        this.update({ error: "BAD_RESPONSE" });
    }
  }
  handlePacket(bytes) {
    let headerBytes = this.transportVersion === 2 ? 8 : 6;
    if (bytes.byteLength < headerBytes || bytes.byteLength > 1200 + headerBytes || !this.hasValidRoom()) return;
    let view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), peerId = view.getUint32(0, !0), port = view.getUint16(4, !0), sourcePort = headerBytes === 8 ? view.getUint16(6, !0) : port;
    if (port === 0 || sourcePort === 0) return;
    let data = bytes.slice(headerBytes);
    this.packetQueue.length >= 256 || this.queuedPacketBytes + data.byteLength > 2097152 || (this.packetQueue.push({ peerId, port, sourcePort, data }), this.queuedPacketBytes += data.byteLength, this.publishPacketCount());
  }
  asBytes(value) {
    return value instanceof ArrayBuffer ? new Uint8Array(value) : ArrayBuffer.isView(value) ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength) : null;
  }
  sendControl(message) {
    let socket = this.socket;
    if (this.disposed || this.currentState.status !== "connected" || !socket || socket.readyState !== WebSocket.OPEN) return !1;
    try {
      let payload = JSON.stringify(message);
      return controlBytes(payload) > 65536 || socket.bufferedAmount + controlBytes(payload) > 1048576 ? !1 : (this.lastOperation = typeof message.type == "string" ? message.type.slice(0, 24) : "request", this.update({ error: null, errorDetail: null }), socket.send(payload), !0);
    } catch {
      return !1;
    }
  }
  hasValidRoom() {
    return this.currentState.status === "connected" && this.currentState.lobby !== null;
  }
  completeConnect(transportVersion) {
    if (this.connectTimer !== void 0 && clearTimeout(this.connectTimer), this.connectTimer = void 0, this.pendingPeerId === null) return;
    let peerId = this.pendingPeerId;
    this.pendingPeerId = null, this.transportVersion = transportVersion, this.lastOperation = "", this.update({ status: "connected", peerId, error: null, errorDetail: null }), this.resolveConnect?.(), this.resolveConnect = null, this.rejectConnect = null, this.connectPromise = null;
  }
  clearRoomState() {
    this.update({ lobby: null, roster: [], privateCode: null, started: !1 });
  }
  clearPacketQueue() {
    this.packetQueue = [], this.queuedPacketBytes = 0, this.publishPacketCount();
  }
  validName(name) {
    return typeof name == "string" && name.trim().length > 0 && name.trim().length <= 48 && !/[\u0000-\u001f\u007f]/.test(name);
  }
  invalidRequest(detail) {
    return this.update({ error: "BAD_REQUEST", errorDetail: detail.slice(0, 160) }), !1;
  }
  describeServerError(code) {
    switch (code) {
      case "BAD_REQUEST":
        return `The server rejected the ${this.lastOperation || "lobby"} request (BAD_REQUEST).`;
      case "FULL":
        return "The lobby has no open player slots.";
      case "NOT_FOUND":
        return "The lobby or private code could not be found.";
      case "HOST_LEFT":
        return "The host left the lobby.";
      case "HOST_DISCONNECTED":
        return "The host disconnected.";
      default:
        return `The multiplayer request failed (${code}).`;
    }
  }
  rejectPendingConnect(error) {
    this.connectTimer !== void 0 && clearTimeout(this.connectTimer), this.connectTimer = void 0, this.rejectConnect?.(error), this.resolveConnect = null, this.rejectConnect = null, this.connectPromise = null;
  }
  update(patch) {
    this.currentState = { ...this.currentState, ...patch }, this.rememberResumable();
    try {
      this.onChange(this.currentState);
    } catch {
    }
  }
};

// doom3-page/src/nativeNotices.ts
var pending = [], mainMenuOnly = /* @__PURE__ */ new Set(), announcedOffline = !1, bootedOffline = !1, announcedReconnect = !1;
function sanitize(message) {
  return message.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 200);
}
function queueNativeNotice(message, atMainMenuOnly = !1) {
  let text = sanitize(message);
  if (text && !pending.includes(text))
    for (atMainMenuOnly && mainMenuOnly.add(text), pending.push(text); pending.length > 4; ) mainMenuOnly.delete(pending.shift());
}
function nativeNoticeMainMenuOnly() {
  return mainMenuOnly.has(pending[0]) ? 1 : 0;
}
function nativeNoticeCount() {
  return pending.length;
}
function peekNativeNotice() {
  return pending[0] ?? "";
}
function dismissNativeNotice() {
  mainMenuOnly.delete(pending.shift());
}
function markBootedOffline(offline) {
  bootedOffline = offline, offline && !announcedOffline && (announcedOffline = !0, queueNativeNotice("Unable to connect to the server. Cached single-player play is available; online features are unavailable.", !0)), offline || (announcedReconnect = !0);
}
function isBootedOffline() {
  return bootedOffline;
}
function announceReconnected(online) {
  !online || !bootedOffline || announcedReconnect || (announcedReconnect = !0, queueNativeNotice("Connected to internet."));
}

// doom3-page/src/nativeMultiplayer.ts
async function copyInviteCode(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText)
      return await navigator.clipboard.writeText(text), !0;
  } catch {
  }
  try {
    let area = document.createElement("textarea");
    area.value = text, area.setAttribute("readonly", ""), area.style.position = "fixed", area.style.top = "-1000px", area.style.opacity = "0", document.body.appendChild(area), area.select();
    let copied = document.execCommand("copy");
    return document.body.removeChild(area), copied;
  } catch {
    return !1;
  }
}
function createNativeMultiplayerBridge(client, changed) {
  let privateChoice = !1, coopSavePicker = !1, coopCampaignPicker = 0, coopConnecting = !1, localError = "", localErrorCode = "", listKind = "versus", revision = 0, scanningUntil = 0, operationEpoch = 0, notify = () => {
    client.state.lobby || (coopConnecting = !1), ++revision, changed();
  }, report = (message, code = "BAD_REQUEST") => {
    localError = message.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 160), localErrorCode = code, notify();
  }, clearLocalError = () => {
    localError = "", localErrorCode = "";
  }, connected = (action) => {
    let epoch = ++operationEpoch;
    clearLocalError(), client.connect().then(() => {
      epoch === operationEpoch && action();
    }).catch((error) => {
      epoch === operationEpoch && report(String(error?.message || "Could not connect to the multiplayer service."), "CONNECTION_FAILED");
    });
  }, errors = {
    FULL: "This game is full.",
    NOT_FOUND: "That lobby or private code is no longer available.",
    HOST_LEFT: "The host left the lobby.",
    HOST_DISCONNECTED: "The host disconnected.",
    MATCH_ENDED_NO_OPPONENTS: "Match ended: no opponents remain.",
    WAITING_FOR_PLAYERS: "At least two players must be in the lobby before the host can start.",
    LIST_TIMEOUT: "The room list took too long to arrive. Press Refresh to try again.",
    BAD_REQUEST: "The lobby request could not be completed."
  };
  return {
    getNumber(key) {
      let state = client.state;
      switch (key) {
        case "mpStatus":
          return state.status === "connected" ? 2 : state.status === "connecting" ? 1 : 0;
        case "mpRevision":
          return revision;
        case "mpScanning":
          return state.status !== "disconnected" && !state.error && (state.listing || Date.now() < scanningUntil) ? 1 : 0;
        case "mpRoomKind":
          return state.lobby?.kind === "coop" ? 1 : 0;
        case "mpPeerId":
          return state.peerId ?? 0;
        case "mpHostPeerId":
          return state.lobby?.hostPeerId ?? 0;
        case "mpLobbyCount":
          return state.lobbies.filter((room) => room.kind === listKind).length;
        case "mpInRoom":
          return state.lobby ? 1 : 0;
        case "mpRoomPlayers":
          return state.lobby?.players ?? 0;
        case "mpRoomMax":
          return state.lobby?.maxPlayers ?? 0;
        case "mpRoomLives":
          return state.lobby?.coopLives ?? 3;
        case "mpHostLoading":
          return state.lobby?.hostLoading ? 1 : 0;
        case "mpCoopConnecting":
          return coopConnecting && state.lobby?.kind === "coop" && !state.error && !localErrorCode ? 1 : 0;
        case "mpIsHost":
          return state.lobby?.hostPeerId === state.peerId && state.peerId !== null ? 1 : 0;
        case "mpPrivate":
          return state.lobby ? Number(state.lobby.private) : Number(privateChoice);
        case "mpStarted":
          return state.started ? 1 : 0;
        case "mpErrorCode":
          return localErrorCode || state.error ? 1 : 0;
        case "mpCoopSavePicker":
          return coopSavePicker ? 1 : 0;
        case "mpCoopCampaignPicker":
          return coopCampaignPicker ? 1 : 0;
        case "mpCoopDevPicker":
          return coopCampaignPicker === 2 ? 1 : 0;
        case "mpCanReconnect":
          return client.canReconnect ? 1 : 0;
        case "mpReconnectKind":
          return client.resumableGame?.kind === "coop" ? 1 : 0;
      }
      return 0;
    },
    getText(key) {
      let state = client.state, match = /^mpLobby(Name|Id|Occupancy)(\d{1,3})$/.exec(key);
      if (match) {
        let room = state.lobbies.filter((room2) => room2.kind === listKind)[Number(match[2])];
        return room ? match[1] === "Name" ? room.name : match[1] === "Id" ? room.id : `${room.players}/${room.maxPlayers}` : "";
      }
      let peer = /^mpRoster(\d)$/.exec(key);
      if (peer) return state.roster[Number(peer[1])]?.name ?? "";
      switch (key) {
        case "mpRoomId":
          return state.lobby?.id ?? "";
        case "mpRoomKind":
          return state.lobby?.kind ?? "";
        case "mpRoomMap":
          return state.lobby?.map ?? "";
        case "mpRoomMode":
          return state.lobby?.mode ?? "";
        case "mpRoomName":
          return state.lobby?.name ?? "";
        case "mpPrivateCode":
          return state.privateCode ?? "";
        case "mpReconnectName": {
          let game = client.resumableGame;
          return game ? game.kind === "coop" ? `${game.name} (co-op)` : game.name : "";
        }
        case "mpError":
          return localErrorCode || state.error || "";
        case "mpErrorMessage":
          return localError || (state.error === "WAITING_FOR_PLAYERS" ? errors.WAITING_FOR_PLAYERS : state.errorDetail || errors[state.error ?? ""] || state.error || "");
      }
      return "";
    },
    action(command) {
      if (!command.startsWith("mp")) return;
      if (command.length > 512) {
        report("Multiplayer command is too long.");
        return;
      }
      notify();
      let [name, ...parts] = command.split("|");
      if (clearLocalError(), ["mpCancelPending", "mpLeave", "mpDisconnect", "mpConnectionLost", "mpNativeError"].includes(name) && ++operationEpoch, name === "mpCancelPending") {
        client.state.lobby || client.disconnect(), scanningUntil = 0, notify();
        return;
      }
      if (name === "mpConnect" && parts.length === 0) connected(() => {
      });
      else if (name === "mpListVersus" || name === "mpListCoop") {
        if (parts.length !== 0) {
          report("Room list command has unexpected fields.");
          return;
        }
        listKind = name === "mpListCoop" ? "coop" : "versus", scanningUntil = Date.now() + 650, connected(() => {
          client.list(listKind);
        });
      } else if (name === "mpTogglePrivacy") {
        if (parts.length !== 0) {
          report("Privacy command has unexpected fields.");
          return;
        }
        client.state.lobby ? client.privacy(!client.state.lobby.private) : (privateChoice = !privateChoice, changed());
      } else if (name === "mpCreate") {
        if (parts.length < 6 || parts.length > 8) {
          report("Create command must include kind, name, mode, player count, privacy, map, and optional co-op lives and friendly fire.");
          return;
        }
        let [kind, roomName, mode, count, privacy, map] = parts, coopLives = parts[6] ?? "3", friendlyFire = parts[7] ?? "0";
        if (friendlyFire !== "0" && friendlyFire !== "1") {
          report("Friendly Fire must be enabled or disabled.");
          return;
        }
        if (kind !== "coop" && kind !== "versus") {
          report("Lobby kind must be versus or coop.");
          return;
        }
        if (!roomName.trim() || roomName.trim().length > 48 || /[\u0000-\u001f\u007f]/.test(roomName)) {
          report("Lobby name must be 1\u201348 characters and contain no control characters.");
          return;
        }
        if (kind === "coop" ? mode !== "coop" : !["deathmatch", "tourney", "team_deathmatch", "lastman", "ctf"].includes(mode)) {
          report(kind === "coop" ? "Co-op mode must be coop." : "Choose a supported versus mode.");
          return;
        }
        if (!/^[0-9]+$/.test(count) || Number(count) < 2 || Number(count) > (kind === "coop" ? 2 : 8)) {
          report(kind === "coop" ? "Co-op lobbies must have exactly two player slots." : "Versus lobbies must have 2\u20138 player slots.");
          return;
        }
        if (privacy !== "0" && privacy !== "1") {
          report("Privacy must be public or private.");
          return;
        }
        if (kind === "coop" && (!/^[0-9]+$/.test(coopLives) || Number(coopLives) < 1 || Number(coopLives) > 10)) {
          report("Co-op lives must be an integer from 1 to 10.");
          return;
        }
        if (map && !/^[a-z0-9_]{1,64}$/i.test(map)) {
          report("Map must be a basename using letters, numbers, and underscores.");
          return;
        }
        connected(() => {
          client.create({
            name: roomName,
            kind,
            mode,
            maxPlayers: Number(count),
            private: privacy === "1",
            ...kind === "coop" ? { coopLives: Number(coopLives), friendlyFire: friendlyFire === "1" } : {},
            ...map ? { map } : {}
          });
        });
      } else if (name === "mpJoin") {
        if (parts.length !== 1 || !/^[a-z0-9_-]{1,64}$/i.test(parts[0])) {
          report("Lobby ID must contain 1\u201364 letters, numbers, dashes, or underscores.");
          return;
        }
        connected(() => {
          client.join({ lobbyId: parts[0] });
        });
      } else if (name === "mpCode") {
        if (parts.length !== 1 || !/^[a-z0-9_-]{1,64}$/i.test(parts[0])) {
          report("Private code must contain 1\u201364 letters, numbers, dashes, or underscores.");
          return;
        }
        connected(() => {
          client.join({ code: parts[0] });
        });
      } else if (name === "mpLeave") {
        if (parts.length !== 0) {
          report("Leave command has unexpected fields.");
          return;
        }
        client.clearResumableGame(), client.leave(), coopSavePicker = !1, coopCampaignPicker = 0, clearLocalError(), changed();
      } else if (name === "mpValidateResume")
        client.resumableGame && connected(() => {
          client.validateResumable();
        });
      else if (name === "mpBeginCoopConnect")
        client.state.lobby?.kind === "coop" && client.state.lobby.hostPeerId === client.state.peerId && (coopConnecting = !0, coopSavePicker = !1, coopCampaignPicker = 0, notify());
      else if (name === "mpHostLoading" || name === "mpHostReady") {
        let lobby = client.state.lobby;
        lobby?.kind === "coop" && lobby.hostPeerId === client.state.peerId && (name === "mpHostReady" && (coopConnecting = !1), client.setHostLoading(name === "mpHostLoading"));
      } else if (name === "mpReconnect") {
        if (parts.length !== 0) {
          report("Reconnect command has unexpected fields.");
          return;
        }
        if (!client.canReconnect) {
          report("There is no game left to reconnect to.", "NOT_FOUND");
          return;
        }
        connected(() => {
          client.reconnect();
        });
      } else if (name === "mpCopyCode") {
        if (parts.length !== 0) {
          report("Copy command has unexpected fields.");
          return;
        }
        let code = client.state.lobby?.private ? client.state.privateCode ?? "" : "";
        if (!code) {
          report("This lobby has no invite code.", "NOT_FOUND");
          return;
        }
        copyInviteCode(code).then((copied) => {
          copied ? queueNativeNotice("Copied to clipboard") : report("Could not copy the invite code to the clipboard.");
        });
      } else if (name === "mpDisconnect") {
        if (parts.length !== 0) {
          report("Disconnect command has unexpected fields.");
          return;
        }
        client.disconnect(), coopSavePicker = !1, coopCampaignPicker = 0, clearLocalError();
      } else if (name === "mpOpenCoopCampaignPicker" || name === "mpOpenCoopDevPicker" || name === "mpCloseCoopCampaignPicker") {
        let lobby = client.state.lobby;
        if (parts.length || !lobby || lobby.kind !== "coop" || lobby.hostPeerId !== client.state.peerId) {
          report("Only the co-op host can choose a campaign.");
          return;
        }
        coopCampaignPicker = name === "mpCloseCoopCampaignPicker" ? 0 : name === "mpOpenCoopDevPicker" ? 2 : 1, changed();
      } else if (name === "mpOpenCoopSavePicker" || name === "mpCloseCoopSavePicker") {
        if (parts.length !== 0) {
          report("Co-op save-picker command has unexpected fields.");
          return;
        }
        let lobby = client.state.lobby;
        if (!lobby || lobby.kind !== "coop" || lobby.hostPeerId !== client.state.peerId || client.state.peerId === null) {
          coopSavePicker = !1, report("Only the co-op host can choose a campaign save.");
          return;
        }
        coopSavePicker = name === "mpOpenCoopSavePicker", clearLocalError(), changed();
      } else if (name === "mpStart") {
        if (parts.length !== 0) {
          report("Start command has unexpected fields.");
          return;
        }
        client.start();
      } else if (name === "mpClearError") {
        if (parts.length !== 0) {
          report("Clear-error command has unexpected fields.");
          return;
        }
        clearLocalError(), client.clearError();
      } else name === "mpConnectionLost" ? (client.disconnect(), coopSavePicker = !1, coopCampaignPicker = 0, clearLocalError()) : name === "mpNativeError" && parts.length === 1 ? (client.leave(), coopSavePicker = !1, coopCampaignPicker = 0, report(parts[0], "NATIVE_ERROR")) : report("Unknown or malformed multiplayer command.");
    },
    notify
  };
}

// doom3-page/src/saveSync.ts
var dbName = "/doom3_save_data", storeName = "FILE_DATA", ledgerKey = "doom3-save-sync-ledger-v1", savePrefix = dbName, syncingAccountId, enabled = !1, timer, uploading = !1, dirty = !1, lastUploadError = null;
function allowed2(path) {
  return path.length <= 512 && !path.split("/").some((p) => !p || p === "." || p === "..") && !/[\\\x00-\x1f\x7f]/.test(path) && (path.startsWith("base/savegame/") || ["base/doom3.cfg", "base/config.cfg"].includes(path) || /^base\/doomclassic\/savegame\/.+\.dsg$/i.test(path));
}
function openSaves() {
  return new Promise((resolve, reject) => {
    let request2 = indexedDB.open(dbName, 21);
    request2.onupgradeneeded = () => {
      let store = request2.result.objectStoreNames.contains(storeName) ? request2.transaction.objectStore(storeName) : request2.result.createObjectStore(storeName);
      store.indexNames.contains("timestamp") || store.createIndex("timestamp", "timestamp");
    }, request2.onsuccess = () => resolve(request2.result), request2.onerror = () => reject(request2.error), request2.onblocked = () => reject(new Error("Close other game tabs before changing save sync."));
  });
}
async function hash(bytes) {
  let digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
}
async function localFiles() {
  let db = await openSaves(), entries = await new Promise((resolve, reject) => {
    let tx = db.transaction(storeName, "readonly"), result = [], request2 = tx.objectStore(storeName).openCursor();
    request2.onsuccess = () => {
      let cursor = request2.result;
      if (!cursor) return;
      let relative = String(cursor.key).slice(savePrefix.length + 1), entry = cursor.value;
      String(cursor.key).startsWith(savePrefix + "/") && (entry.mode & 61440) === 32768 && allowed2(relative) && result.push({ path: relative, entry }), cursor.continue();
    }, tx.oncomplete = () => resolve(result), tx.onerror = () => reject(tx.error);
  }).finally(() => db.close()), files = [];
  for (let { path, entry } of entries) {
    let bytes = new Uint8Array(entry.contents || []);
    files.push({ path, bytes, sha256: await hash(bytes), mtimeMs: new Date(entry.timestamp).getTime() });
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
function fingerprint(files) {
  return files.map((file) => file.path + ":" + file.sha256).sort().join(`
`);
}
async function manifest() {
  let response = await fetch("/__browser_sync/manifest", { cache: "no-store", headers: accountHeaders(), signal: AbortSignal.timeout(5e3) });
  if (!response.ok) throw new Error("Save sync is unavailable on this server. Your local saves are safe.");
  return response.json();
}
async function restore(remote) {
  let files = [], total = 0;
  if (!Array.isArray(remote.files) || remote.files.length > 1024) throw new Error("Invalid save sync manifest.");
  for (let entry of remote.files) {
    if (!allowed2(entry.path) || !Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > 64 * 1024 * 1024 || !Number.isFinite(entry.mtimeMs)) throw new Error("Invalid synced save file.");
    if (total += entry.size, total > 128 * 1024 * 1024) throw new Error("Synced saves exceed the transfer limit.");
    let response = await fetch("/__browser_sync/file?path=" + encodeURIComponent(entry.path), { cache: "no-store", headers: accountHeaders() });
    if (!response.ok) throw new Error("Could not download a synced save. Local saves were kept.");
    let bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== entry.size || await hash(bytes) !== entry.sha256) throw new Error("A synced save failed its integrity check.");
    files.push({ ...entry, bytes });
  }
  let db = await openSaves(), recoveryPrefix = "/doom3_save_recovery/" + (syncingAccountId || "legacy") + "/" + crypto.randomUUID();
  await new Promise((resolve, reject) => {
    let tx = db.transaction(storeName, "readwrite"), store = tx.objectStore(storeName), cursor = store.openCursor();
    cursor.onsuccess = () => {
      let item = cursor.result;
      if (item) {
        String(item.key).startsWith(savePrefix + "/") && allowed2(String(item.key).slice(savePrefix.length + 1)) && (store.put(item.value, recoveryPrefix + "/" + String(item.key).slice(savePrefix.length + 1)), item.delete()), item.continue();
        return;
      }
      let now = /* @__PURE__ */ new Date();
      savePrefix !== dbName && (store.put({ mode: 16895, timestamp: now }, dbName + "/accounts"), store.put({ mode: 16895, timestamp: now }, savePrefix));
      for (let file of files) {
        let parts = file.path.split("/"), dir = savePrefix;
        for (let part of parts.slice(0, -1))
          dir += "/" + part, store.put({ mode: 16895, timestamp: now }, dir);
        store.put({ mode: 33206, timestamp: new Date(file.mtimeMs), contents: file.bytes }, savePrefix + "/" + file.path);
      }
    }, tx.oncomplete = () => resolve(), tx.onerror = () => reject(tx.error), tx.onabort = () => reject(tx.error || new Error("Synced saves could not be stored."));
  }).finally(() => db.close());
}
function saveLedger(remote, local) {
  localStorage.setItem(ledgerKey, JSON.stringify({ revision: remote.revision, fingerprint: fingerprint(local) }));
}
function readLedger() {
  try {
    return JSON.parse(localStorage.getItem(ledgerKey) || "null");
  } catch {
    return null;
  }
}
function accountSavePath(id) {
  if (!/^[a-f0-9]{32}$/.test(id)) throw new Error("Invalid account save identifier.");
  return dbName + "/accounts/" + id;
}
async function prepareSaveSync(syncEnabled, accountId, importLegacy = !1) {
  if (syncingAccountId = accountId, savePrefix = accountId ? accountSavePath(accountId) : dbName, ledgerKey = "doom3-save-sync-ledger-v1" + (accountId ? ":" + accountId : ""), enabled = !1, !syncEnabled) return;
  let remote = await manifest(), local = await localFiles();
  fingerprint(local) !== fingerprint(remote.files) && (await restore(remote), localStorage.removeItem("doom3-profile-name-v1")), saveLedger(remote, remote.files), enabled = !0;
}
function base64(bytes) {
  let parts = [];
  for (let offset = 0; offset < bytes.length; offset += 32768) parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 32768)));
  return btoa(parts.join(""));
}
async function upload() {
  if (enabled) {
    if (uploading) {
      dirty = !0;
      return;
    }
    uploading = !0, lastUploadError = null;
    try {
      let files = await localFiles(), ledger = readLedger();
      if (ledger?.fingerprint === fingerprint(files)) return;
      if (files.length > 1024 || files.some((file) => file.bytes.length > 64 * 1024 * 1024) || files.reduce((sum, file) => sum + file.bytes.length, 0) > 128 * 1024 * 1024) throw new Error("Save sync limit exceeded. Local saves are preserved.");
      let response = await fetch("/__browser_sync/snapshot", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...accountHeaders() },
        cache: "no-store",
        body: JSON.stringify({ baseRevision: ledger?.revision || "", files: files.map((file) => ({ path: file.path, mtimeMs: file.mtimeMs, sha256: file.sha256, base64: base64(file.bytes) })) })
      });
      if (response.status === 409) throw new Error("Another browser updated your synced saves. Local saves were kept; restart before syncing again.");
      if (!response.ok) throw new Error("Save sync upload failed. Local saves are preserved.");
      let remote = await response.json();
      saveLedger(remote, files), document.dispatchEvent(new CustomEvent("doom3-sync-status", { detail: "Saves synced" }));
    } catch (error) {
      lastUploadError = error instanceof Error ? error : new Error("Save sync failed."), document.dispatchEvent(new CustomEvent("doom3-sync-status", { detail: error instanceof Error ? error.message : "Save sync failed." }));
    } finally {
      uploading = !1, dirty && (dirty = !1, schedule());
    }
  }
}
function schedule() {
  enabled && (timer !== void 0 && window.clearTimeout(timer), timer = window.setTimeout(() => {
    timer = void 0, upload();
  }, 500));
}
document.addEventListener("doom3-saves-persisted", schedule);
document.addEventListener("visibilitychange", () => {
  document.hidden && upload();
});
async function flushSaveSync() {
  for (timer !== void 0 && window.clearTimeout(timer), timer = void 0; uploading; ) await new Promise((resolve) => window.setTimeout(resolve, 25));
  if (await upload(), lastUploadError) throw lastUploadError;
}
function setSaveSyncEnabled(value) {
  enabled = value;
}
function accountHeaders() {
  return syncingAccountId ? { "X-DOOM-Account": syncingAccountId } : {};
}
async function applyPendingAccountRemoval() {
  let raw = localStorage.getItem("doom3-deleted-account-v1");
  if (!raw) return;
  let value = JSON.parse(raw), prefix = accountSavePath(value.id), db = await openSaves();
  await new Promise((resolve, reject) => {
    let tx = db.transaction(storeName, "readwrite"), store = tx.objectStore(storeName), cursor = store.openCursor();
    cursor.onsuccess = () => {
      let item = cursor.result;
      if (!item) return;
      let key = String(item.key);
      (key === prefix || key.startsWith(prefix + "/") || value.owner && (key === dbName + "/base" || key.startsWith(dbName + "/base/"))) && item.delete(), item.continue();
    }, tx.oncomplete = () => resolve(), tx.onerror = () => reject(tx.error), tx.onabort = () => reject(tx.error);
  }).finally(() => db.close()), localStorage.removeItem("doom3-save-sync-ledger-v1:" + value.id), localStorage.removeItem("doom3-deleted-account-v1");
}

// doom3-page/src/accountUI.ts
var currentAccount = null, initialized = !1, cancelPendingConfirmation = null, dialog = () => document.querySelector("#account-dialog"), content = () => document.querySelector("#account-dialog-content"), confirmation = () => document.querySelector("#account-confirm"), confirmContent = () => document.querySelector("#account-confirm-content");
function escaped(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
async function request(path, method = "GET", body) {
  let response = await fetch(path, {
    method,
    cache: "no-store",
    credentials: "same-origin",
    headers: body === void 0 ? void 0 : { "Content-Type": "application/json" },
    body: body === void 0 ? void 0 : JSON.stringify(body)
  }), result = {};
  try {
    result = await response.json();
  } catch {
  }
  if (!response.ok) throw new Error(typeof result.error == "string" ? result.error : `Request failed (${response.status}).`);
  return result;
}
function setCurrentAccount(user) {
  currentAccount = user;
  let trigger = document.querySelector("#account-trigger"), name = document.querySelector("#account-trigger-name");
  trigger && (trigger.hidden = !user), name && (name.textContent = user?.name || "Account"), document.dispatchEvent(new CustomEvent("doom3-account-changed", { detail: { user } }));
}
function getCurrentAccount() {
  return currentAccount;
}
function leaving() {
  document.dispatchEvent(new CustomEvent("doom3-account-leaving"));
  let callback = window.doom3BeforeAccountLeave;
  return callback ? callback() : Promise.resolve();
}
async function logoutAccount() {
  await leaving(), await request("/__session/logout", "POST", {}), setCurrentAccount(null), window.location.reload();
}
function showError(target, error) {
  let node = target.querySelector("[data-error]");
  node || (node = document.createElement("p"), node.className = "account-error", node.dataset.error = "", node.setAttribute("role", "alert"), target.append(node)), node.textContent = error instanceof Error ? error.message : "Something went wrong. Try again.";
}
function shell(title, subtitle, back = !1) {
  return `<header class="account-head"><div><h2 id="account-dialog-title">${escaped(title)}</h2><p>${escaped(subtitle)}</p></div><button class="account-close" type="button" data-close aria-label="Close">\xD7</button></header>${back ? '<button class="account-back" type="button" data-profile>\u2039 Profile</button>' : ""}<div class="account-body">`;
}
function end() {
  return "</div>";
}
function open(html) {
  dialog().classList.remove("account-quick"), content().innerHTML = html, dialog().open || dialog().showModal();
}
function openAccountMenu() {
  let user = currentAccount;
  if (!user) return;
  let admin = user.role === "owner" || user.role === "op";
  open(shell("Account", `${user.name} \xB7 ${user.email}`) + `<nav class="account-menu-actions" aria-label="Account actions">
    <button class="account-menu-action" type="button" data-menu-profile><span>Manage profile</span><span aria-hidden="true">\u203A</span></button>
    ${admin ? '<button class="account-menu-action" type="button" data-admin><span>Manage accounts</span><span aria-hidden="true">\u203A</span></button>' : ""}
    <button class="account-menu-action account-menu-logout" type="button" data-logout><span>Logout</span><span aria-hidden="true">\u2197</span></button>
  </nav>` + end()), dialog().classList.add("account-quick");
}
function openProfile() {
  let user = currentAccount;
  if (!user) return;
  let controls = `<section class="account-section"><h3>Profile details</h3><form data-form="profile" class="account-form">
    <label>Display name<input name="name" value="${escaped(user.name)}" maxlength="80" required autocomplete="name"></label>
    <label>Email address<input name="email" type="email" value="${escaped(user.email)}" maxlength="254" required autocomplete="email"></label>
    <button class="account-primary" type="submit">Save profile</button><p class="account-error" data-error role="alert"></p>
  </form></section>
  <section class="account-section"><h3>Password</h3><button class="account-secondary" type="button" data-password-panel>Change password</button></section>
  <section class="account-section account-danger"><h3>Delete account</h3><p>Deleting your account permanently removes its profile and all saves stored for it.</p><button class="account-danger-button" type="button" data-delete-profile>Delete my account</button></section>
  <footer class="account-footer"><span>${escaped(user.role === "owner" ? "Owner" : user.role === "op" ? "Operator" : "Player")}</span></footer>`;
  open(shell("Manage profile", `${user.name} \xB7 ${user.email}`) + controls + end());
}
function openPasswordPanel() {
  currentAccount && (open(shell("Change password", "Choose a new password for this account.", !0) + `<form data-form="password" class="account-form">
    <label>Current password<input name="currentPassword" type="password" autocomplete="current-password" required maxlength="256"></label>
    <label>New password<input name="newPassword" type="password" autocomplete="new-password" required minlength="12" maxlength="256"></label>
    <label>Confirm new password<input name="confirmPassword" type="password" autocomplete="new-password" required maxlength="256"></label>
    <p class="account-error" data-error role="alert"></p><div class="account-actions"><button class="account-secondary" type="button" data-profile>Cancel</button><button class="account-primary" type="submit">Save new password</button></div>
  </form>` + end()), content().querySelector('[name="currentPassword"]')?.focus());
}
async function confirmDialog(title, description, submitLabel, input) {
  cancelPendingConfirmation?.(), confirmContent().innerHTML = `<header class="account-head"><div><h2 id="account-confirm-title">${escaped(title)}</h2><p>${escaped(description)}</p></div><button class="account-close" type="button" data-cancel aria-label="Close">\xD7</button></header><form data-form="confirm" class="account-form">${input ? `<label>${escaped(input.label)}<input name="${escaped(input.name)}" type="${escaped(input.type || "text")}" value="${escaped(input.value || "")}" required autocomplete="off"></label>` : ""}<p class="account-error" data-error role="alert"></p><div class="account-actions"><button class="account-secondary" type="button" data-cancel>Cancel</button><button class="account-danger-button" type="submit">${escaped(submitLabel)}</button></div></form>`;
  let modal = confirmation();
  return new Promise((resolve) => {
    let settled = !1, form = confirmContent().querySelector('[data-form="confirm"]'), cancelButtons = [...confirmContent().querySelectorAll("[data-cancel]")], onSubmit = (event) => {
      event.preventDefault();
      let data = new FormData(form);
      finish(String(input ? data.get(input.name) || "" : "confirmed"));
    }, onCancelButton = () => finish(null), onCancel = (event) => {
      event.preventDefault(), finish(null);
    }, onBackdrop = (event) => {
      event.target === modal && finish(null);
    }, onClose = () => {
      modal.open || finish(null);
    }, cleanup = () => {
      form.removeEventListener("submit", onSubmit);
      for (let button of cancelButtons) button.removeEventListener("click", onCancelButton);
      modal.removeEventListener("cancel", onCancel), modal.removeEventListener("click", onBackdrop), modal.removeEventListener("close", onClose), cancelPendingConfirmation === cancelCurrent && (cancelPendingConfirmation = null);
    }, finish = (value) => {
      settled || (settled = !0, cleanup(), modal.open && modal.close(), resolve(value));
    }, cancelCurrent = () => finish(null);
    cancelPendingConfirmation = cancelCurrent, form.addEventListener("submit", onSubmit);
    for (let button of cancelButtons) button.addEventListener("click", onCancelButton);
    modal.addEventListener("cancel", onCancel), modal.addEventListener("click", onBackdrop), modal.addEventListener("close", onClose), modal.open || modal.showModal(), form.querySelector("input")?.focus();
  });
}
async function openDeleteAccount() {
  if (!currentAccount) return;
  let password = await confirmDialog("Delete your account?", "This permanently deletes your account and every save attached to it. This cannot be undone.", "Continue", { label: "Enter your password to continue", name: "password", type: "password" });
  if (!(password === null || await confirmDialog("Last check", "All game saves for this account will be lost.", "Delete account", { label: "Type DELETE to confirm", name: "confirm" }) !== "DELETE"))
    try {
      await leaving(), await request("/__session/profile", "DELETE", { password, confirm: "DELETE" }), window.doom3AfterAccountDelete?.(), setCurrentAccount(null), window.location.reload();
    } catch (error) {
      openProfile(), showError(content(), error);
    }
}
async function manageAccounts() {
  if (!currentAccount || currentAccount.role !== "owner" && currentAccount.role !== "op") return;
  let actor = currentAccount, rows = [];
  try {
    rows = (await request("/__session/accounts")).accounts;
  } catch (error) {
    open(shell("Manage accounts", "Account administration", !0) + `<p class="account-error">${escaped(error instanceof Error ? error.message : "Could not load accounts.")}</p>` + end());
    return;
  }
  let rowHtml = (a) => {
    let canEdit = actor.role === "owner" || a.role === "player";
    return `<tr data-account-row="${escaped(a.id)}"><td><input type="checkbox" aria-label="Select ${escaped(a.name)}" value="${escaped(a.id)}" data-select-account></td><td>${canEdit ? `<button class="account-link" type="button" data-edit="${escaped(a.id)}">${escaped(a.name)}</button>` : escaped(a.name)}<small>${escaped(a.email)}</small></td><td><span class="role-tag">${escaped(a.role)}</span></td><td><button class="table-action" type="button" data-saves="${escaped(a.id)}">Saves</button><button class="table-action" type="button" data-revoke="${escaped(a.id)}">Sign out</button></td></tr>`;
  }, html = `<section class="account-section"><div class="admin-toolbar"><label class="search-label">Find account<input type="search" data-search placeholder="Name or email"></label><button class="account-primary" type="button" data-new-account>Add account</button><button class="account-danger-button" type="button" data-delete-selected disabled>Delete selected</button></div>
    <div class="account-table-wrap"><table class="account-table"><thead><tr><th></th><th>Account</th><th>Access</th><th>Actions</th></tr></thead><tbody>${rows.map(rowHtml).join("")}</tbody></table></div><p class="account-empty" ${rows.length ? "hidden" : ""}>No accounts yet. Add a player or operator to begin.</p><p class="account-error" data-error role="alert"></p></section>`;
  open(shell("Manage accounts", `${rows.length} ${rows.length === 1 ? "account" : "accounts"}`, !0) + html + end());
}
function accountForm(isNew, account) {
  let user = currentAccount;
  if (!user || user.role !== "owner" && user.role !== "op") return;
  let roles = user.role === "owner" ? account?.role === "owner" ? ["owner"] : ["player", "op"] : ["player"];
  open(shell(isNew ? "Add account" : "Edit account", isNew ? "Create a sign-in for this game." : account?.email || "", !0) + `<form data-form="account" class="account-form">
    <label>Display name<input name="name" value="${escaped(account?.name)}" maxlength="80" required autocomplete="name"></label>
    <label>Email address<input name="email" type="email" value="${escaped(account?.email)}" maxlength="254" required autocomplete="email"></label>
    <label>Access level<select name="role" ${roles.length === 1 ? "disabled" : ""}>${roles.map((role) => `<option value="${role}" ${account?.role === role || !account && role === "player" ? "selected" : ""}>${role === "owner" ? "Owner" : role === "op" ? "Operator" : "Player"}</option>`).join("")}</select></label>
    <label>${isNew ? "Temporary password" : "New password (optional)"}<input name="password" type="password" ${isNew ? 'required minlength="12"' : ""} autocomplete="new-password" minlength="12" maxlength="256"></label>
    <p class="account-error" data-error role="alert"></p><div class="account-actions"><button class="account-secondary" type="button" data-admin>Cancel</button><button class="account-primary" type="submit">${isNew ? "Create account" : "Save changes"}</button></div>
  </form>` + end());
  let form = content().querySelector('[data-form="account"]');
  form.onsubmit = async (event) => {
    event.preventDefault();
    let data = new FormData(form), body = { name: String(data.get("name")), email: String(data.get("email")), role: roles.length === 1 ? roles[0] : String(data.get("role")) }, password = String(data.get("password") || "");
    password && (body.password = password);
    try {
      await request(isNew ? "/__session/accounts" : `/__session/accounts/${encodeURIComponent(account.id)}`, isNew ? "POST" : "PATCH", body), await manageAccounts();
    } catch (error) {
      showError(form, error);
    }
  };
}
function bindEvents() {
  initialized || (initialized = !0, document.querySelector("#account-trigger")?.addEventListener("click", openAccountMenu), document.addEventListener("click", async (event) => {
    let target = event.target.closest("[data-close], [data-profile], [data-menu-profile], [data-password-panel], [data-admin], [data-logout], [data-delete-profile], [data-new-account], [data-edit], [data-saves], [data-revoke], [data-delete-selected]");
    if (target) {
      if (target.hasAttribute("data-close")) dialog().close();
      else if (target.hasAttribute("data-profile")) openProfile();
      else if (target.hasAttribute("data-menu-profile")) openProfile();
      else if (target.hasAttribute("data-password-panel")) openPasswordPanel();
      else if (target.hasAttribute("data-admin")) await manageAccounts();
      else if (target.hasAttribute("data-logout"))
        try {
          await logoutAccount();
        } catch (error) {
          showError(content(), error);
        }
      else if (target.hasAttribute("data-delete-profile")) await openDeleteAccount();
      else if (target.hasAttribute("data-new-account")) accountForm(!0);
      else if (target.hasAttribute("data-edit")) {
        let id = target.getAttribute("data-edit"), account = (await request("/__session/accounts")).accounts.find((row) => row.id === id);
        account && accountForm(!1, account);
      } else if (target.hasAttribute("data-revoke")) {
        let id = target.getAttribute("data-revoke");
        try {
          id === currentAccount?.id && await leaving(), await request(`/__session/accounts/${encodeURIComponent(id)}/logout`, "POST", {}), id === currentAccount?.id ? (setCurrentAccount(null), window.location.reload()) : target.textContent = "Signed out";
        } catch (error) {
          showError(content(), error);
        }
      } else if (target.hasAttribute("data-saves")) {
        let id = target.getAttribute("data-saves");
        try {
          let saves = await request(`/__session/accounts/${encodeURIComponent(id)}/saves`), section = content().querySelector("[data-error]")?.parentElement;
          if (section) {
            let listing = section.querySelector(".save-list");
            listing || (listing = document.createElement("div"), listing.className = "save-list", section.append(listing)), listing.innerHTML = saves.files.length ? `<h3>Stored saves</h3><ul>${saves.files.map((file) => `<li><a href="/__session/accounts/${encodeURIComponent(id)}/saves/file?path=${encodeURIComponent(file.path)}" download>${escaped(file.path)}</a><span>${(file.size / 1024).toFixed(1)} KB</span></li>`).join("")}</ul>` : '<p class="account-empty">No saves stored for this account.</p>';
          }
        } catch (error) {
          showError(content(), error);
        }
      } else if (target.hasAttribute("data-delete-selected")) {
        let ids = [...content().querySelectorAll("[data-select-account]:checked")].map((input) => input.value);
        if (!ids.length || await confirmDialog("Delete selected accounts?", `${ids.length} account${ids.length === 1 ? "" : "s"} and their saves will be permanently deleted.`, "Delete accounts", { label: "Type DELETE to confirm", name: "confirm" }) !== "DELETE") return;
        try {
          let deletingSelf = ids.includes(currentAccount?.id || "");
          deletingSelf && await leaving(), await request("/__session/accounts", "DELETE", { ids, confirm: "DELETE" }), deletingSelf ? (setCurrentAccount(null), window.location.reload()) : await manageAccounts();
        } catch (error) {
          showError(content(), error);
        }
      }
    }
  }), document.addEventListener("input", (event) => {
    let target = event.target;
    if (!target.matches("[data-search]")) return;
    let query = target.value.trim().toLocaleLowerCase();
    content().querySelectorAll("[data-account-row]").forEach((row) => {
      row.hidden = !row.textContent.toLocaleLowerCase().includes(query);
    });
  }), document.addEventListener("change", (event) => {
    if (!event.target.matches("[data-select-account]")) return;
    let button = content().querySelector("[data-delete-selected]");
    button && (button.disabled = !content().querySelector("[data-select-account]:checked"));
  }), document.addEventListener("submit", async (event) => {
    let form = event.target.closest('form[data-form="profile"], form[data-form="password"]');
    if (!form) return;
    event.preventDefault();
    let data = new FormData(form);
    try {
      if (form.dataset.form === "profile") {
        let name = String(data.get("name")).trim(), email = String(data.get("email")).trim();
        if (!await confirmDialog("Save profile changes?", `Change your profile to ${name} \xB7 ${email}?`, "Save changes")) return;
        let result = await request("/__session/profile", "PATCH", { name, email });
        setCurrentAccount(result.user), openProfile();
      } else {
        let currentPassword = String(data.get("currentPassword")), newPassword = String(data.get("newPassword")), confirmPassword = String(data.get("confirmPassword"));
        if (newPassword !== confirmPassword) throw new Error("The new passwords do not match.");
        await request("/__session/password", "POST", { currentPassword, newPassword }), openProfile();
      }
    } catch (error) {
      showError(form, error);
    }
  }), dialog().addEventListener("click", (event) => {
    event.target === dialog() && dialog().close();
  }));
}
function initializeAccountUI(status) {
  bindEvents(), setCurrentAccount(status.authenticated && status.user || null);
}
async function showAccountLogin() {
  bindEvents();
  let form = document.querySelector("#access-form"), input = document.querySelector("#access-password"), login = document.querySelector("#access-login"), error = document.querySelector("#access-error"), button = form.querySelector('button[type="submit"]'), track = document.querySelector(".progress-track"), detail = document.querySelector("#loading-detail"), label = document.querySelector("#loading-status");
  return label.textContent = "Sign in to continue", detail.textContent = "Use the account provided by your game host.", track.hidden = !0, form.hidden = !1, login.focus({ preventScroll: !0 }), new Promise((resolve) => {
    form.onsubmit = async (event) => {
      if (event.preventDefault(), !button.disabled) {
        button.disabled = !0, error.textContent = "", label.textContent = "Signing in\u2026", detail.textContent = "Checking your account", button.textContent = "Signing in\u2026", form.setAttribute("aria-busy", "true"), label.classList.add("signing-in");
        try {
          await request("/__session/login", "POST", { login: login.value.trim(), password: input.value });
          let state = await request("/__session/status");
          if (!state.authenticated || !state.user) throw new Error("The sign-in cookie was not accepted. Allow site data, then try again.");
          input.value = "", form.hidden = !0, track.hidden = !1, form.onsubmit = null, initializeAccountUI(state), resolve(state.user);
        } catch (reason) {
          label.textContent = "Sign in to continue", detail.textContent = "Use the account provided by your game host.", error.textContent = reason instanceof Error ? reason.message : "Could not sign in.", input.select();
        } finally {
          button.disabled = !1, button.textContent = "Sign in", form.removeAttribute("aria-busy"), label.classList.remove("signing-in");
        }
      }
    };
  });
}

// doom3-page/src/privateAccess.ts
async function requirePrivateAccess() {
  return null;
}

// doom3-page/src/browserPreferences.ts
var preferenceKey = "doom3-browser-preferences-v1", defaults = {
  cacheMode: 2,
  persistSaves: 1,
  browserSync: 0,
  developerMenu: 0,
  enableConsole: 0,
  aspect: 0,
  resolutionIndex: 0,
  audioOutput: 0,
  frameRateCap: 60,
  skipIntro: 1,
  pauseAudioUnfocused: 1
}, browserPreferences = { ...defaults }, multiplayerEnabled = !1;
async function applyServerBrowserDefaults() {
}
var localBrowserTesting = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(window.location?.hostname);
try {
  let saved = JSON.parse(localStorage.getItem(preferenceKey) ?? "{}");
  for (let key of Object.keys(defaults))
    Number.isSafeInteger(saved[key]) && (browserPreferences[key] = saved[key]);
} catch {
}
browserPreferences.cacheMode = Math.max(0, Math.min(3, browserPreferences.cacheMode));
browserPreferences.aspect = Math.max(0, Math.min(4, browserPreferences.aspect));
for (let key of ["persistSaves", "browserSync", "developerMenu", "enableConsole", "skipIntro", "pauseAudioUnfocused"])
  browserPreferences[key] = browserPreferences[key] ? 1 : 0;
try {
  localStorage.removeItem("doom3-last-session-v1");
} catch {
}
var audioContexts = /* @__PURE__ */ new Set(), focusAudio = createFocusAudioPolicy(
  () => browserPreferences.pauseAudioUnfocused === 1,
  () => !document.hidden && (typeof document.hasFocus != "function" || document.hasFocus())
), audioDevices = [{ deviceId: "default", label: "System default" }], storageBytes = 0, statusMessage = "", accountBusy = !1, accountStatus = "";
async function nativeAccountAction(command) {
  if (!accountBusy) {
    accountBusy = !0, accountStatus = "Please wait...", notifySettingsChanged();
    try {
      if (command === "accountLogout") {
        await logoutAccount();
        return;
      }
      let separator = command.indexOf("|"), operation = command.slice(0, separator), values = JSON.parse(command.slice(separator + 1));
      if (!Array.isArray(values) || values.some((value) => typeof value != "string")) throw new Error("Invalid profile request.");
      let path = operation === "accountPassword" ? "/__session/password" : "/__session/profile", deleting = operation === "accountDelete", body;
      if (operation === "accountSave") body = { name: values[0], email: values[1] };
      else if (operation === "accountPassword") {
        if (values[1] !== values[2]) throw new Error("New passwords do not match.");
        body = { currentPassword: values[0], newPassword: values[1] };
      } else if (deleting) body = { password: values[0], confirm: "DELETE" };
      else throw new Error("Unknown profile request.");
      let response = await fetch(path, {
        method: deleting ? "DELETE" : operation === "accountSave" ? "PATCH" : "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      }), result = await response.json();
      if (!response.ok) throw new Error(result.error || "Profile request failed.");
      if (deleting) {
        window.doom3AfterAccountDelete?.(), setCurrentAccount(null), window.location.reload();
        return;
      }
      result.user && setCurrentAccount(result.user), accountStatus = operation === "accountPassword" ? "Password changed." : "Profile saved.";
    } catch (error) {
      accountStatus = error instanceof Error ? error.message : "Profile request failed.";
    } finally {
      accountBusy = !1, notifySettingsChanged();
    }
  }
}
var refreshStoragePending = !1, assetLeaseRelease = null, fullscreenRequestPending = !1, monitorRefreshRate = 60, refreshProbePending = !1, refreshProbeFinished = !1, refreshWaiters = /* @__PURE__ */ new Set(), audioSelectionPending = !1, audioPermissionAttempted = !1, selectedAudioDeviceId = "";
try {
  selectedAudioDeviceId = localStorage.getItem("doom3-audio-output-v1") ?? "";
} catch {
}
var browserDisplayState = new Int32Array(typeof SharedArrayBuffer < "u" ? new SharedArrayBuffer(16396 * Int32Array.BYTES_PER_ELEMENT) : new ArrayBuffer(16396 * Int32Array.BYTES_PER_ELEMENT)), menuBridgeReady = !1;
function notifySettingsChanged() {
  Atomics.add(browserDisplayState, 4, 1), menuBridgeReady && publishBrowserMenuState(browserDisplayState, bridge);
}
function probeDisplayRefresh() {
  if (refreshProbePending || typeof window.requestAnimationFrame != "function" || document.hidden) return;
  refreshProbePending = !0;
  let intervals = [], previous2 = 0, frames = 0, sample = (time) => {
    if (document.hidden) {
      refreshProbePending = !1;
      return;
    }
    let elapsed = time - previous2;
    if (previous2 && elapsed > 0 && elapsed < 100 && intervals.push(elapsed), previous2 = time, ++frames < 90) {
      window.requestAnimationFrame(sample);
      return;
    }
    if (refreshProbePending = !1, refreshProbeFinished = !0, intervals.sort((a, b) => a - b), intervals.length >= 60) {
      let median = intervals[Math.floor(intervals.length / 2)], measured = 1e3 / median, nearest = [60, 75, 90, 100, 120, 144, 165, 180, 200, 240, 360].reduce((a, b) => Math.abs(a - measured) < Math.abs(b - measured) ? a : b);
      intervals[Math.floor(intervals.length * 0.9)] < median * 1.15 && Math.abs(nearest - measured) / nearest < 0.04 && nearest !== monitorRefreshRate && (monitorRefreshRate = nearest, notifySettingsChanged());
    }
    for (let resolve of refreshWaiters) resolve();
    refreshWaiters.clear();
  };
  window.requestAnimationFrame(sample);
}
async function waitForDisplayCadence() {
  refreshProbeFinished || document.hidden || (probeDisplayRefresh(), await new Promise((resolve) => {
    let finish = () => {
      window.clearTimeout(timer2), refreshWaiters.delete(finish), resolve();
    }, timer2 = window.setTimeout(finish, 2e3);
    refreshWaiters.add(finish);
  }));
}
var multiplayer = new MultiplayerClient((state) => {
  Atomics.store(browserDisplayState, 5, 0), Atomics.store(browserDisplayState, 6, state.peerId ?? 0), Atomics.store(browserDisplayState, 7, state.lobby?.hostPeerId ?? 0), state.status === "connected" && state.lobby && Atomics.store(browserDisplayState, 5, 1), nativeMultiplayer.notify(), notifySettingsChanged();
});
window.doom3Multiplayer = multiplayer;
multiplayer.setPacketCounter(browserDisplayState);
var nativeMultiplayer = createNativeMultiplayerBridge(multiplayer, notifySettingsChanged);
function frameRates() {
  let values = [60];
  return monitorRefreshRate >= 120 && values.push(120), !multiplayer.state.lobby && monitorRefreshRate > 60 && !values.includes(monitorRefreshRate) && values.push(monitorRefreshRate), values.sort((a, b) => a - b);
}
function systemSize() {
  let ratio = window.devicePixelRatio || 1;
  return [Math.max(1, Math.round(screen.width * ratio)), Math.max(1, Math.round(screen.height * ratio))];
}
function fullscreenKind() {
  return document.fullscreenElement ? 1 : 0;
}
function browserF11Active() {
  if (document.fullscreenElement) return !1;
  if (typeof window.matchMedia == "function" && window.matchMedia("(display-mode: fullscreen)").matches) return !0;
  let browserFullscreen = window.fullScreen;
  return typeof browserFullscreen == "boolean" ? browserFullscreen : screen.width > 0 && screen.height > 0 && Math.abs(innerWidth - screen.width) <= 2 && Math.abs(innerHeight - screen.height) <= 2;
}
function chosenAspect() {
  let [w, h] = systemSize();
  return [w / h, 4 / 3, 16 / 10, 16 / 9, 21 / 9][browserPreferences.aspect] ?? w / h;
}
function resolutionModes() {
  let [sw, sh] = systemSize(), aspect = chosenAspect(), fitW = Math.min(sw, Math.round(sh * aspect)), fitH = Math.round(fitW / aspect), modes = [[fitW, fitH]];
  for (let height of [480, 600, 720, 768, 800, 900, 1080, 1200, 1440, 1600, 1800, 2160]) {
    let width = Math.round(height * aspect / 2) * 2;
    width <= fitW && height <= fitH && (width !== fitW || height !== fitH) && modes.push([width, height]);
  }
  return modes;
}
function publishDisplaySize() {
  let canvas2 = document.querySelector("#canvas");
  if (!canvas2) return;
  let width, height, fullscreen = fullscreenKind() !== 0;
  if (document.documentElement.dataset.doom3Fullscreen = fullscreen ? "1" : "0", fullscreen) {
    let aspect = chosenAspect(), cssWidth = Math.min(innerWidth, innerHeight * aspect), cssHeight = Math.min(innerHeight, innerWidth / aspect);
    Object.assign(canvas2.style, {
      width: `${cssWidth}px`,
      height: `${cssHeight}px`,
      left: `${(innerWidth - cssWidth) / 2}px`,
      top: `${(innerHeight - cssHeight) / 2}px`,
      right: "auto",
      bottom: "auto"
    });
    let modes = resolutionModes(), index = Math.max(0, Math.min(modes.length - 1, browserPreferences.resolutionIndex));
    index !== browserPreferences.resolutionIndex && (browserPreferences.resolutionIndex = index, persistPreferences()), [width, height] = modes[index];
  } else {
    Object.assign(canvas2.style, { width: "100vw", height: "100vh", left: "0", top: "0", right: "auto", bottom: "auto" });
    let rect = canvas2.getBoundingClientRect();
    width = Math.max(1, Math.round(rect.width * (devicePixelRatio || 1))), height = Math.max(1, Math.round(rect.height * (devicePixelRatio || 1)));
  }
  Atomics.add(browserDisplayState, 0, 1), Atomics.store(browserDisplayState, 1, width), Atomics.store(browserDisplayState, 2, height), Atomics.store(browserDisplayState, 3, fullscreen ? 1 : 0), Atomics.add(browserDisplayState, 0, 1);
}
var nextStorageProbe = 0;
async function refreshStorage() {
  if (!(refreshStoragePending || Date.now() < nextStorageProbe)) {
    nextStorageProbe = Date.now() + 5e3, refreshStoragePending = !0;
    try {
      let next = (await navigator.storage.estimate()).usage ?? 0;
      next !== storageBytes && (storageBytes = next, notifySettingsChanged());
    } catch {
    } finally {
      refreshStoragePending = !1;
    }
  }
}
async function refreshAudioDevices() {
  let selectedId = selectedAudioDeviceId || audioDevices[browserPreferences.audioOutput]?.deviceId;
  try {
    let devices = await navigator.mediaDevices?.enumerateDevices();
    audioDevices = [{ deviceId: "default", label: "System default" }];
    for (let device of devices ?? [])
      device.kind === "audiooutput" && device.deviceId && device.deviceId !== "default" && audioDevices.push({ deviceId: device.deviceId, label: device.label || `Audio output ${audioDevices.length}` });
    browserPreferences.audioOutput = Math.max(0, audioDevices.findIndex((device) => device.deviceId === selectedId)), notifySettingsChanged();
  } catch {
  }
}
function persistPreferences() {
  try {
    localStorage.setItem(preferenceKey, JSON.stringify(browserPreferences));
  } catch {
    statusMessage = "Browser settings could not be saved.";
  }
  notifySettingsChanged();
}
async function selectAudioOutput(index) {
  let output = audioDevices[index];
  if (!output || !audioContexts.size) return;
  let contexts = [...audioContexts];
  if (!contexts.some((context) => typeof context.setSinkId != "function"))
    try {
      await Promise.all(contexts.map((context) => context.setSinkId(output.deviceId === "default" ? "" : output.deviceId))), browserPreferences.audioOutput = index, selectedAudioDeviceId = output.deviceId === "default" ? "" : output.deviceId;
      try {
        localStorage.setItem("doom3-audio-output-v1", selectedAudioDeviceId);
      } catch {
      }
      persistPreferences();
    } catch (error) {
      statusMessage = `Audio output could not be selected: ${String(error)}`, notifySettingsChanged();
    }
}
async function chooseAudioOutput() {
  let media = navigator.mediaDevices;
  if (!(!media || audioSelectionPending)) {
    audioSelectionPending = !0;
    try {
      if (await refreshAudioDevices(), audioDevices.length > 1) {
        await selectAudioOutput((browserPreferences.audioOutput + 1) % audioDevices.length);
        return;
      }
      if (media.selectAudioOutput) {
        let device = await media.selectAudioOutput();
        await refreshAudioDevices();
        let index = audioDevices.findIndex((output) => output.deviceId === device.deviceId);
        index < 0 && (index = audioDevices.length, audioDevices.push(device)), await selectAudioOutput(index);
      } else {
        if (await refreshAudioDevices(), audioDevices.length <= 1 && media.getUserMedia && !audioPermissionAttempted) {
          audioPermissionAttempted = !0;
          let stream = await media.getUserMedia({ audio: !0 });
          for (let track of stream.getTracks()) track.stop();
          await refreshAudioDevices();
        }
        audioDevices.length > 1 && await selectAudioOutput((browserPreferences.audioOutput + 1) % audioDevices.length);
      }
    } catch (error) {
      statusMessage = error instanceof DOMException && error.name === "NotAllowedError" ? "Audio device permission was declined. System output is active." : `Audio output could not be selected: ${String(error)}`, notifySettingsChanged();
    } finally {
      audioSelectionPending = !1;
    }
  }
}
async function setFullscreen(enabled2, offerGesture = !0) {
  let kind = fullscreenKind();
  if (!(fullscreenRequestPending || !!kind === enabled2)) {
    fullscreenRequestPending = !0, document.documentElement.dataset.doom3DisplayTransition = "1", document.dispatchEvent(new Event("doom3-display-transition"));
    try {
      enabled2 ? (browserPreferences.resolutionIndex = 0, await document.documentElement.requestFullscreen()) : await document.exitFullscreen();
    } catch (error) {
      if (statusMessage = `Full screen requires a click: ${String(error)}`, enabled2 && offerGesture) {
        let gate = document.getElementById("fullscreen-gate");
        gate && (gate.hidden = !1), document.getElementById("fullscreen-enter")?.focus();
      }
    } finally {
      fullscreenRequestPending = !1, publishDisplaySize(), notifySettingsChanged();
      let canvas2 = document.querySelector("#canvas");
      document.documentElement.dataset.doom3Exited !== "1" && canvas2?.focus({ preventScroll: !0 }), window.setTimeout(() => {
        delete document.documentElement.dataset.doom3DisplayTransition, document.hasFocus() && document.documentElement.dataset.doom3Exited !== "1" && canvas2?.focus({ preventScroll: !0 });
      }, 350);
    }
  }
}
async function enterGameFullscreen() {
  if (await setFullscreen(!0, !1), !document.fullscreenElement) throw new Error("Use Enter full screen to allow the game to enter fullscreen.");
}
function updateFullscreenGate() {
  let gate = document.getElementById("fullscreen-gate");
  if (!gate || document.documentElement.dataset.doom3Exited === "1") return;
  let f11 = !localBrowserTesting && browserF11Active(), awaitingPlay = document.documentElement.dataset.doom3AwaitingPlay === "1", wasHidden = gate.hidden;
  gate.hidden = !awaitingPlay && !f11;
  let play = document.getElementById("play-game"), enter = document.getElementById("fullscreen-enter");
  play && (play.hidden = !awaitingPlay), enter && (enter.hidden = awaitingPlay), !gate.hidden && wasHidden && (document.pointerLockElement && document.exitPointerLock(), (awaitingPlay ? play : enter)?.focus({ preventScroll: !0 }));
  let message = document.getElementById("fullscreen-message");
  message && (message.textContent = f11 ? "F11 browser fullscreen is unsupported. Enter game fullscreen for reliable mouse and Escape controls." : "Ready to play.");
  let windowed = document.getElementById("fullscreen-windowed");
  windowed && (windowed.hidden = !awaitingPlay || f11);
}
async function holdAssetCacheLease() {
  if (!navigator.locks || assetLeaseRelease) return;
  let granted = () => {
  }, ready = new Promise((resolve) => {
    granted = resolve;
  });
  navigator.locks.request("doom3-bfg-active-assets-v1", { mode: "shared" }, async () => {
    await new Promise((resolve) => {
      assetLeaseRelease = resolve, granted();
    });
  }), await ready;
}
async function applyPendingAssetClear() {
  if (localStorage.getItem("doom3-clear-all") === "1")
    throw navigator.locks ? (await navigator.locks.request("doom3-bfg-active-assets-v1", { mode: "exclusive", ifAvailable: !0 }, async (lock) => {
      if (!lock) throw new Error("Close the other game tabs, then reload to clear all local game data.");
      await new Promise((resolve, reject) => {
        let request2 = indexedDB.deleteDatabase("/doom3_save_data");
        request2.onsuccess = () => resolve(), request2.onerror = () => reject(request2.error), request2.onblocked = () => reject(new Error("Another game tab is using your profile. Close it and reload."));
      });
      let root2 = await navigator.storage.getDirectory();
      for (let name of ["permanent", "map-cache", "sessions"])
        try {
          await root2.removeEntry(name, { recursive: !0 });
        } catch (error) {
          if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
        }
      if (!(await fetch("/__session/logout", { method: "POST", credentials: "same-origin" })).ok) throw new Error("Could not revoke device trust. Reload to retry clearing data.");
      for (let key of Object.keys(localStorage)) key.startsWith("doom3-") && localStorage.removeItem(key);
      sessionStorage.clear(), window.location.reload();
    }), new Error("Restarting after clearing local game data\u2026")) : new Error("Close all other game tabs before clearing local data.");
  if (localStorage.getItem("doom3-clear-assets") === "1") {
    if (!navigator.locks) throw new Error("Close other game tabs before clearing the asset cache in this browser.");
    await navigator.locks.request("doom3-bfg-active-assets-v1", { mode: "exclusive", ifAvailable: !0 }, async (lock) => {
      if (!lock) throw new Error("Close the other game tabs, then reload to clear cached game assets.");
      await clearAssetCache(), localStorage.removeItem("doom3-clear-assets");
    });
  }
}
var bridge = {
  getNumber(key) {
    if (key === "nativeNoticeMainMenuOnly") return nativeNoticeMainMenuOnly();
    if (key === "accountBusy") return accountBusy ? 1 : 0;
    if (key === "nativeNoticeCount") return nativeNoticeCount();
    if (key === "offline") return navigator.onLine === !1 ? 1 : 0;
    if (key.startsWith("mp")) return nativeMultiplayer.getNumber(key);
    if (key === "fullscreen") return fullscreenKind() ? 1 : 0;
    if (key === "fullscreenKind") return fullscreenKind();
    if (key === "resolutionCount") return resolutionModes().length;
    if (key === "frameRateCount") return frameRates().length;
    if (key === "frameRateMax") return frameRates().at(-1) ?? 60;
    if (key === "startupFrameRateCap") {
      let cap = browserPreferences.frameRateCap;
      return frameRates().filter((rate) => rate <= cap).at(-1) ?? 60;
    }
    return /^frameRateValue\d$/.test(key) ? frameRates()[Number(key.slice(-1))] ?? 60 : key === "audioOutputCount" ? audioDevices.length : key === "audioOutputSupported" ? audioContexts.size && [...audioContexts].every((c) => typeof c.setSinkId == "function") && (navigator.mediaDevices?.selectAudioOutput || typeof navigator.mediaDevices?.getUserMedia == "function" || audioDevices.length > 1) ? 1 : 0 : key === "audioSplitSupported" ? 1 : key === "storageBytes" ? (refreshStorage(), storageBytes) : Number(browserPreferences[key] ?? 0);
  },
  publishSnapshot() {
    publishBrowserMenuState(browserDisplayState, bridge);
  },
  getText(key) {
    if (key === "nativeNoticeText") return peekNativeNotice();
    if (key === "connectionStatus") return navigator.onLine === !1 ? "Offline" : "";
    if (key.startsWith("mp")) return nativeMultiplayer.getText(key);
    if (key === "statusMessage") return statusMessage;
    if (key === "profileName") return getCurrentAccount()?.name || localStorage.getItem("doom3-profile-name-v1") || "Marine";
    if (key === "profileEmail") return getCurrentAccount()?.email || "";
    if (key === "accountStatus") return accountStatus;
    if (key === "rendererName") return "WebGL 2";
    if (key === "audioOutputName") return audioDevices[browserPreferences.audioOutput]?.label ?? "System default";
    if (key === "resolutionName") {
      if (!fullscreenKind()) return "Windowed";
      let modes = resolutionModes(), index = Math.max(0, Math.min(modes.length - 1, browserPreferences.resolutionIndex));
      return `${index === 0 ? "Native " : ""}${modes[index][0]} x ${modes[index][1]}`;
    }
    return key === "aspectName" ? ["System", "4:3", "16:10", "16:9", "21:9"][browserPreferences.aspect] : key === "storageSummary" ? (refreshStorage(), `${(storageBytes / 1048576).toFixed(0)} MiB`) : "";
  },
  setNumber(key, value) {
    if (!Number.isSafeInteger(value)) return;
    let ranges = {
      cacheMode: [0, 3],
      persistSaves: [0, 1],
      developerMenu: [0, 1],
      enableConsole: [0, 1],
      skipIntro: [0, 1],
      pauseAudioUnfocused: [0, 1],
      aspect: [0, 4],
      resolutionIndex: [0, resolutionModes().length - 1],
      frameRateCap: [60, 360]
    };
    if (key === "audioOutput") {
      selectAudioOutput(value);
      return;
    }
    if (key === "fullscreen") {
      bridge.action(value ? "fullscreen" : "windowed");
      return;
    }
    let range = ranges[key];
    range && (key === "frameRateCap" && !frameRates().includes(value) || (browserPreferences[key] = Math.max(range[0], Math.min(range[1], value)), key === "pauseAudioUnfocused" && focusAudio.sync(), key === "browserSync" && (value && (browserPreferences.persistSaves = 1), setSaveSyncEnabled(!1), statusMessage = value ? "Restart to enable save sync." : "Save sync disabled."), key === "persistSaves" && !value && !getCurrentAccount() && (browserPreferences.browserSync = 0, setSaveSyncEnabled(!1)), key === "aspect" && (browserPreferences.resolutionIndex = 0), persistPreferences(), (key === "aspect" || key === "resolutionIndex") && publishDisplaySize()));
  },
  action(name) {
    if (name === "accountReset") {
      accountBusy || (accountStatus = "");
      return;
    }
    if (name.startsWith("account")) {
      nativeAccountAction(name);
      return;
    }
    if (name === "nativeNoticeDismiss") {
      dismissNativeNotice();
      return;
    }
    if (name.startsWith("mp")) {
      if (!multiplayerEnabled && !["mpDisconnect", "mpLeave", "mpCancelPending", "mpClearError"].includes(name)) {
        queueNativeNotice("Multiplayer is disabled by this server.");
        return;
      }
      nativeMultiplayer.action(name);
      return;
    }
    if (name === "manageProfile") openProfile();
    else if (name === "deleteAccount") openDeleteAccount();
    else if (name === "restart") window.location.reload();
    else if (name === "clearData")
      setSaveSyncEnabled(!1), localStorage.setItem("doom3-clear-all", "1"), window.location.reload();
    else if (name.startsWith("setProfileName|")) {
      let value = name.slice(15).trim();
      value.length > 0 && value.length <= 32 && !/[\x00-\x1f\x7f|]/.test(value) && (localStorage.setItem("doom3-profile-name-v1", value), notifySettingsChanged());
    } else name === "clearAssetCache" ? (localStorage.setItem("doom3-clear-assets", "1"), window.location.reload()) : name === "windowed" ? setFullscreen(!1) : name === "fullscreen" ? setFullscreen(!0) : name === "selectAudioOutput" ? chooseAudioOutput() : name === "previousAudioOutput" && (audioDevices.length > 1 ? selectAudioOutput((browserPreferences.audioOutput - 1 + audioDevices.length) % audioDevices.length) : chooseAudioOutput());
  }
};
window.doom3BrowserBridge = bridge;
menuBridgeReady = !0;
publishBrowserMenuState(browserDisplayState, bridge);
window.setInterval(() => publishBrowserMenuState(browserDisplayState, bridge), 250);
window.addEventListener("online", () => {
  announceReconnected(!0), nativeMultiplayer.notify(), notifySettingsChanged();
});
window.addEventListener("offline", () => {
  nativeMultiplayer.notify(), notifySettingsChanged();
});
document.addEventListener("doom3-audio-context", (event) => {
  let context = event.detail?.context;
  context && (audioContexts.add(context), focusAudio.register(context), selectedAudioDeviceId && refreshAudioDevices().then(() => {
    let index = audioDevices.findIndex((device) => device.deviceId === selectedAudioDeviceId);
    index >= 0 && selectAudioOutput(index);
  }), notifySettingsChanged());
});
document.addEventListener("doom3-sync-status", (event) => {
  statusMessage = event.detail, notifySettingsChanged();
});
document.addEventListener("doom3-profile-name", (event) => {
  let name = event.detail?.trim();
  name && name.length <= 32 && !/[\x00-\x1f\x7f|]/.test(name) && localStorage.setItem("doom3-profile-name-v1", name), notifySettingsChanged();
});
document.addEventListener("doom3-single-player", () => multiplayer.disconnect());
document.addEventListener("doom3-engine-stopped", () => multiplayer.disconnect());
window.addEventListener("resize", () => {
  publishDisplaySize(), notifySettingsChanged(), probeDisplayRefresh();
});
window.addEventListener("focus", publishDisplaySize);
window.addEventListener("focus", () => focusAudio.sync());
window.addEventListener("blur", () => focusAudio.sync());
window.addEventListener("pointerdown", () => focusAudio.sync());
window.addEventListener("keydown", (event) => {
  event.key === "F11" && (document.documentElement.dataset.doom3DisplayTransition = "1", document.dispatchEvent(new Event("doom3-display-transition")), window.setTimeout(publishDisplaySize, 100), window.setTimeout(publishDisplaySize, 500), window.setTimeout(() => {
    delete document.documentElement.dataset.doom3DisplayTransition;
  }, 1200));
});
document.addEventListener("fullscreenchange", () => {
  publishDisplaySize(), notifySettingsChanged(), probeDisplayRefresh(), updateFullscreenGate();
});
window.addEventListener("resize", updateFullscreenGate);
document.addEventListener("doom3-account-changed", notifySettingsChanged);
document.addEventListener("visibilitychange", () => {
  focusAudio.sync(), document.hidden || probeDisplayRefresh();
});
navigator.mediaDevices?.addEventListener("devicechange", () => {
  refreshAudioDevices();
});
var monitorProbeTimer, lastScreen = `${screen.width}:${screen.height}:${devicePixelRatio}`;
typeof window.setInterval == "function" && (monitorProbeTimer = window.setInterval(() => {
  if (document.hidden) return;
  let currentScreen = `${screen.width}:${screen.height}:${devicePixelRatio}`;
  currentScreen !== lastScreen && (lastScreen = currentScreen, publishDisplaySize()), probeDisplayRefresh();
}, 1e4));
window.addEventListener("pagehide", () => {
  assetLeaseRelease?.(), assetLeaseRelease = null, multiplayer.dispose(), monitorProbeTimer !== void 0 && window.clearInterval(monitorProbeTimer);
});
refreshAudioDevices();
refreshStorage();
publishDisplaySize();
probeDisplayRefresh();

// doom3-page/src/piKeys.ts
var root = document.documentElement;
function tap(code, keyCode) {
  let target = document.activeElement ?? document, send = (type) => target.dispatchEvent(new KeyboardEvent(type, {
    code,
    key: code,
    keyCode,
    which: keyCode,
    bubbles: !0,
    cancelable: !0
  }));
  send("keydown"), window.setTimeout(() => send("keyup"), 60);
}
var keys = {
  ".": { run: () => tap("Escape", 27) },
  // The game's own keys for them; F5 pressed for real reloads the page. Only while the game holds the mouse: in a menu
  // they are typed, as in a save's name.
  ";": { run: () => tap("F5", 116), playing: !0 },
  "'": { run: () => tap("F9", 120), playing: !0 },
  "/": { run: () => {
    setFullscreen(!document.fullscreenElement, !1).catch(() => {
    });
  } }
};
window.addEventListener("keydown", (event) => {
  let key = keys[event.key];
  !key || root.dataset.doom3InGame !== "1" || event.ctrlKey || event.altKey || event.metaKey || event.target instanceof HTMLInputElement || key.playing && root.dataset.doom3RelativeMouse !== "1" || (event.preventDefault(), event.stopImmediatePropagation(), event.repeat || key.run());
}, !0);

// doom3-page/src/pi.ts
var gameUrl = (what) => new URL(`game/${what}`, document.baseURI).href, noTrace = (_what) => Promise.resolve();

// doom3-page/src/offlineShell.ts
async function initializeOfflineShell() {
}
async function prepareOfflineEngine(engineUrl) {
}

// doom3-page/src/browserControls.ts
function installBrowserControls(canvas2, options = {}) {
  let needsFullscreen = () => typeof options.requireFullscreen == "function" ? options.requireFullscreen() : !!options.requireFullscreen, fullscreenGate = document.getElementById("fullscreen-gate"), fullscreenButton = document.getElementById("fullscreen-enter"), windowedButton = document.getElementById("fullscreen-windowed"), fullscreenMessage = document.getElementById("fullscreen-message"), keyboard = navigator.keyboard, escapeHeldTimer, escapeLockRequested = !1, escapeLockAcquired = !1, escapeLockRevision = 0, escapeExitAwaitingKeyUp = !1, lastEscapePress = -1 / 0, ignoreUnlockUntil = 0, onDisplayTransition = () => {
    ignoreUnlockUntil = performance.now() + 1200, unlockFallbackTimer !== void 0 && window.clearTimeout(unlockFallbackTimer), unlockFallbackTimer = void 0, cancelEscapeHold();
  }, pointerWasLocked = document.pointerLockElement === canvas2, unlockFallbackTimer, relativeMouseWanted = document.documentElement.dataset.doom3RelativeMouse === "1", pointerLockRetryPending = !1, pointerLockRetryTimer, pointerLockRequestGeneration = 0, pointerLockRequestReturnsPromise = !1, restoreCanvasFocus = !1, focusGameCanvas = () => {
    document.hasFocus() && !isFullscreenGateVisible() && document.documentElement.dataset.doom3Exited !== "1" && canvas2.focus({ preventScroll: !0 });
  }, requestEscapeLock = () => {
    if (!document.fullscreenElement || !keyboard?.lock || escapeLockRequested) return;
    escapeLockRequested = !0;
    let revision = ++escapeLockRevision;
    keyboard.lock(["Escape", "Tab"]).catch(() => keyboard.lock?.(["Escape"])).then(() => {
      revision === escapeLockRevision && document.fullscreenElement && (escapeLockAcquired = !0);
    }).catch(() => {
      revision === escapeLockRevision && (escapeLockRequested = !1, escapeLockAcquired = !1, options.onError?.("This browser could not lock keyboard Escape while fullscreen."));
    });
  }, scrollKeys = /* @__PURE__ */ new Set([
    "Tab",
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "PageUp",
    "PageDown",
    "Home",
    "End"
  ]), browserShortcutKeys = /* @__PURE__ */ new Set(["F1", "F5", "F11", "F12", "Backspace", "BrowserBack", "BrowserForward"]), isFullscreenGateVisible = () => !!(fullscreenGate && !fullscreenGate.hidden), isFullscreenButtonTarget = (target) => target instanceof Node && !!fullscreenButton?.contains(target), blockGameplayInputBehindGate = (event) => {
    if (isFullscreenGateVisible()) {
      if (!needsFullscreen() && event.key === "Escape") {
        fullscreenGate && (fullscreenGate.hidden = !0), canvas2.focus({ preventScroll: !0 }), event.preventDefault(), event.stopImmediatePropagation();
        return;
      }
      if (!(event.key === "Escape" && event.type === "keyup" && escapeExitAwaitingKeyUp)) {
        if (isFullscreenButtonTarget(event.target) && (event.key === "Enter" || event.key === " ")) {
          event.stopPropagation(), event.stopImmediatePropagation();
          return;
        }
        if (!(browserShortcutKeys.has(event.key) || event.shiftKey && event.key === "F10")) {
          if (event.ctrlKey || event.metaKey || event.altKey) {
            event.stopPropagation(), event.stopImmediatePropagation();
            return;
          }
          event.preventDefault(), event.stopPropagation(), event.stopImmediatePropagation();
        }
      }
    }
  }, blockWheelBehindGate = (event) => {
    isFullscreenGateVisible() && (!event.ctrlKey && !event.metaKey && !event.altKey && event.preventDefault(), event.stopPropagation(), event.stopImmediatePropagation());
  }, onKeyDown = (event) => {
    if (!(needsFullscreen() && fullscreenGate && !fullscreenGate.hidden) && !(document.activeElement !== canvas2 && document.pointerLockElement !== canvas2)) {
      if (scrollKeys.has(event.key) && event.preventDefault(), event.isTrusted && !event.repeat && event.key !== "Escape" && !browserShortcutKeys.has(event.key) && !event.ctrlKey && !event.altKey && !event.metaKey && requestCanvasCapture(!1), event.key === "Escape") {
        if (event.repeat) {
          event.stopPropagation(), event.stopImmediatePropagation();
          return;
        }
        lastEscapePress = performance.now();
      }
      event.key === "Escape" && escapeLockAcquired && (event.preventDefault(), escapeHeldTimer === void 0 && (escapeHeldTimer = window.setTimeout(() => {
        escapeHeldTimer = void 0, escapeExitAwaitingKeyUp = !0, keyboard?.unlock?.(), escapeLockRequested = !1, escapeLockAcquired = !1, ++escapeLockRevision, document.pointerLockElement === canvas2 && document.exitPointerLock(), document.fullscreenElement && document.exitFullscreen();
      }, 2e3)));
    }
  }, onKeyUp = (event) => {
    if (event.key === "Escape" && escapeExitAwaitingKeyUp) {
      escapeExitAwaitingKeyUp = !1, isFullscreenGateVisible() && fullscreenButton?.focus();
      return;
    }
    event.key === "Escape" && escapeHeldTimer !== void 0 && (window.clearTimeout(escapeHeldTimer), escapeHeldTimer = void 0);
  }, onWheel = (event) => {
    event.target instanceof Element && event.target.closest("dialog[open]") || event.preventDefault();
  }, onRelativeMouseIntent = (event) => {
    relativeMouseWanted = event.detail?.enabled === !0, document.documentElement.dataset.doom3RelativeMouse = relativeMouseWanted ? "1" : "0", relativeMouseWanted ? requestCanvasCapture(!document.fullscreenElement) : (clearPointerLockRetry(), unlockFallbackTimer !== void 0 && window.clearTimeout(unlockFallbackTimer), unlockFallbackTimer = void 0, document.pointerLockElement === canvas2 && document.exitPointerLock());
  }, requestCanvasCapture = (requireActiveGesture) => {
    if (document.documentElement.dataset.doom3DomPointerLockReady !== "1" || !relativeMouseWanted || pointerLockRetryPending || document.pointerLockElement === canvas2 || document.documentElement.dataset.doom3InputReady !== "1" || document.documentElement.dataset.doom3Exited === "1" || !document.hasFocus() || document.activeElement !== canvas2 || isFullscreenGateVisible() || needsFullscreen() && !document.fullscreenElement || requireActiveGesture && navigator.userActivation?.isActive !== !0) return;
    let requestGeneration = ++pointerLockRequestGeneration;
    pointerLockRetryPending = !0, pointerLockRetryTimer = window.setTimeout(() => {
      clearPointerLockRetry(requestGeneration);
    }, 2e3);
    try {
      let request2 = canvas2.requestPointerLock();
      request2 && typeof request2.catch == "function" && (pointerLockRequestReturnsPromise = !0, request2.catch(() => {
        clearPointerLockRetry(requestGeneration);
      }));
    } catch {
      clearPointerLockRetry(requestGeneration);
    }
  }, onCanvasPointerDown = (event) => {
    if (!(!event.isTrusted || !relativeMouseWanted || needsFullscreen() && !document.fullscreenElement || isFullscreenGateVisible() || document.pointerLockElement === canvas2) && !pointerLockRetryPending) {
      if (document.documentElement.dataset.doom3DomPointerLockReady === "1") {
        focusGameCanvas(), requestCanvasCapture(!1);
        return;
      }
      pointerLockRetryPending = !0, pointerLockRetryTimer = window.setTimeout(() => {
        pointerLockRetryPending = !1, pointerLockRetryTimer = void 0, relativeMouseWanted && document.pointerLockElement !== canvas2 && options.onError?.("SDL did not regain pointer lock after the click. Click the game area to retry.");
      }, 2e3);
    }
  }, clearPointerLockRetry = (requestGeneration) => {
    requestGeneration !== void 0 && requestGeneration !== pointerLockRequestGeneration || (pointerLockRetryPending = !1, pointerLockRetryTimer !== void 0 && (window.clearTimeout(pointerLockRetryTimer), pointerLockRetryTimer = void 0));
  }, onPointerLockChange = () => {
    let locked = document.pointerLockElement === canvas2;
    if (locked && (clearPointerLockRetry(), unlockFallbackTimer !== void 0 && window.clearTimeout(unlockFallbackTimer), unlockFallbackTimer = void 0, document.documentElement.dataset.doom3DomPointerLockReady === "1" && (!relativeMouseWanted || document.documentElement.dataset.doom3InputReady !== "1" || document.documentElement.dataset.doom3Exited === "1"))) {
      pointerWasLocked = !1, document.exitPointerLock();
      return;
    }
    pointerWasLocked && !locked && (unlockFallbackTimer !== void 0 && window.clearTimeout(unlockFallbackTimer), unlockFallbackTimer = void 0, cancelEscapeHold(), restoreCanvasFocus = !0, focusGameCanvas(), !escapeExitAwaitingKeyUp && performance.now() >= ignoreUnlockUntil && document.documentElement.dataset.doom3DisplayTransition !== "1" && (unlockFallbackTimer = window.setTimeout(() => {
      if (unlockFallbackTimer = void 0, focusGameCanvas(), performance.now() >= ignoreUnlockUntil && relativeMouseWanted && !document.pointerLockElement && document.hasFocus() && document.documentElement.dataset.doom3InputReady === "1" && performance.now() - lastEscapePress > 250 && !isFullscreenGateVisible()) {
        let key = { key: "Escape", code: "Escape", keyCode: 27, bubbles: !0 };
        canvas2.dispatchEvent(new KeyboardEvent("keydown", key)), canvas2.dispatchEvent(new KeyboardEvent("keyup", key));
      }
    }, 50))), pointerWasLocked = locked;
  }, cancelEscapeHold = () => {
    escapeHeldTimer !== void 0 && window.clearTimeout(escapeHeldTimer), escapeHeldTimer = void 0;
  }, onBlur = () => {
    restoreCanvasFocus = document.activeElement === canvas2 || pointerWasLocked, cancelEscapeHold(), escapeExitAwaitingKeyUp = !1;
  }, onFocus = () => {
    restoreCanvasFocus && focusGameCanvas(), restoreCanvasFocus = !1;
  }, onPointerLockError = (event) => {
    if (!pointerLockRetryPending || pointerLockRequestReturnsPromise) return;
    let errorEvent = event, name = errorEvent.error?.name ?? errorEvent.name ?? event.type, message = errorEvent.error?.message ?? errorEvent.message ?? "The browser did not expose an error message.";
    console.warn(`[DOOM 3 browser controls] SDL pointer lock retry failed (${name}): ${message}`, event), clearPointerLockRetry(), options.onError?.(`Pointer lock failed (${name}): ${message}`);
  }, onFullscreenChange = () => {
    document.documentElement.dataset.doom3DisplayTransition === "1" && onDisplayTransition(), document.fullscreenElement ? (fullscreenGate && (fullscreenGate.hidden = !0), requestEscapeLock()) : escapeLockRequested && (keyboard?.unlock?.(), escapeLockRequested = !1, escapeLockAcquired = !1, ++escapeLockRevision, cancelEscapeHold()), needsFullscreen() && !document.fullscreenElement && fullscreenGate && (fullscreenGate.hidden = !1, escapeExitAwaitingKeyUp || fullscreenButton?.focus()), document.hasFocus() && !isFullscreenGateVisible() && canvas2.focus({ preventScroll: !0 }), document.fullscreenElement && relativeMouseWanted && requestCanvasCapture(!1);
  }, enterFullscreen = () => {
    let fullscreenTarget = document.documentElement;
    if (!fullscreenTarget.requestFullscreen) {
      let message = "Fullscreen is unavailable in this browser.";
      fullscreenMessage && (fullscreenMessage.textContent = message), options.onError?.(message);
      return;
    }
    fullscreenTarget.requestFullscreen().then(() => {
      canvas2.focus(), requestEscapeLock();
    }).catch(() => {
      let message = "The browser could not enter fullscreen. Allow fullscreen for this site and try again.";
      fullscreenMessage && (fullscreenMessage.textContent = message), options.onError?.(message);
    });
  }, continueWindowed = () => {
    fullscreenGate && (fullscreenGate.hidden = !0), canvas2.focus({ preventScroll: !0 });
  };
  return canvas2.addEventListener("keydown", onKeyDown, !0), canvas2.addEventListener("keyup", onKeyUp, !0), canvas2.addEventListener("wheel", onWheel, { capture: !0, passive: !1 }), document.addEventListener("wheel", onWheel, { capture: !0, passive: !1 }), document.addEventListener("keydown", blockGameplayInputBehindGate, !0), document.addEventListener("keyup", blockGameplayInputBehindGate, !0), document.addEventListener("keypress", blockGameplayInputBehindGate, !0), document.addEventListener("wheel", blockWheelBehindGate, { capture: !0, passive: !1 }), document.addEventListener("fullscreenchange", onFullscreenChange), document.addEventListener("doom3-display-transition", onDisplayTransition), document.addEventListener("doom3-relative-mouse", onRelativeMouseIntent), canvas2.addEventListener("pointerdown", onCanvasPointerDown, !0), document.addEventListener("pointerlockchange", onPointerLockChange), document.addEventListener("pointerlockerror", onPointerLockError), window.addEventListener("blur", onBlur), window.addEventListener("focus", onFocus), fullscreenButton?.addEventListener("click", enterFullscreen), windowedButton?.addEventListener("click", continueWindowed), needsFullscreen() && !document.fullscreenElement && fullscreenGate && (fullscreenGate.hidden = !1, fullscreenButton?.focus()), requestEscapeLock(), () => {
    canvas2.removeEventListener("keydown", onKeyDown, !0), canvas2.removeEventListener("keyup", onKeyUp, !0), canvas2.removeEventListener("wheel", onWheel, !0), document.removeEventListener("wheel", onWheel, !0), document.removeEventListener("keydown", blockGameplayInputBehindGate, !0), document.removeEventListener("keyup", blockGameplayInputBehindGate, !0), document.removeEventListener("keypress", blockGameplayInputBehindGate, !0), document.removeEventListener("wheel", blockWheelBehindGate, !0), document.removeEventListener("fullscreenchange", onFullscreenChange), document.removeEventListener("doom3-display-transition", onDisplayTransition), document.removeEventListener("doom3-relative-mouse", onRelativeMouseIntent), canvas2.removeEventListener("pointerdown", onCanvasPointerDown, !0), document.removeEventListener("pointerlockchange", onPointerLockChange), document.removeEventListener("pointerlockerror", onPointerLockError), window.removeEventListener("blur", onBlur), window.removeEventListener("focus", onFocus), fullscreenButton?.removeEventListener("click", enterFullscreen), windowedButton?.removeEventListener("click", continueWindowed), escapeHeldTimer !== void 0 && window.clearTimeout(escapeHeldTimer), unlockFallbackTimer !== void 0 && window.clearTimeout(unlockFallbackTimer), clearPointerLockRetry(), escapeLockRequested && keyboard?.unlock?.(), ++escapeLockRevision, escapeLockRequested = !1, escapeLockAcquired = !1;
  };
}

// doom3-page/src/gameDataValidator.ts
var REQUIRED_ROOT_RESOURCES = [
  "_common.resources",
  "_ordered.resources",
  "_sound_pc.resources"
];
function validateGameData(stagedFiles) {
  let pathToFiles = /* @__PURE__ */ new Map(), totalBytes = 0;
  for (let item of stagedFiles) {
    let lower = item.relativePath.toLowerCase();
    pathToFiles.set(lower, item), totalBytes += item.file.size;
  }
  let issues = [], baseFolderFound = Array.from(pathToFiles.keys()).some((k) => k.startsWith("base/"));
  baseFolderFound || issues.push('Missing "base" directory. Please check that game data is configured.');
  let hasDefaultCfg = pathToFiles.has("base/default.cfg");
  hasDefaultCfg || issues.push('Missing "base/default.cfg". This file is required for engine configuration.');
  let foundRootResources = [], missingRootResources = [];
  for (let res of REQUIRED_ROOT_RESOURCES) {
    let target = `base/${res.toLowerCase()}`;
    pathToFiles.has(target) ? foundRootResources.push(res) : missingRootResources.push(res);
  }
  Array.from(pathToFiles.keys()).some(
    (path) => path.startsWith("base/_sound_pc_") && path.endsWith(".resources")
  ) ? foundRootResources.push("_sound_pc_<language>.resources") : missingRootResources.push("_sound_pc_<language>.resources"), missingRootResources.length > 0 && issues.push(`Missing required root resource archive(s): ${missingRootResources.join(", ")}.`);
  let mapResourcesCount = 0;
  for (let k of pathToFiles.keys())
    k.startsWith("base/maps/") && k.endsWith(".resources") && mapResourcesCount++;
  return {
    isValid: issues.length === 0,
    baseFolderFound,
    hasDefaultCfg,
    foundRootResources,
    missingRootResources,
    mapResourcesCount,
    totalFiles: stagedFiles.length,
    totalBytes,
    issues
  };
}

// doom3-page/src/main.ts
var loadingOverlay = document.getElementById("loading-overlay"), loadingProgressBar = document.getElementById("loading-progress-bar"), loadingStatus = document.getElementById("loading-status"), loadingDetail = document.getElementById("loading-detail"), loadingError = document.getElementById("loading-error"), playAgainButton = document.getElementById("play-again"), canvas = document.querySelector("#canvas");
document.documentElement.dataset.doom3DomPointerLockRequested = "1";
var isDevelopmentBuild = !1, activeManifest = null, allMapsCacheController = null, allMapsCacheComplete = !1, levelLoadingOrPlaying = !1;
function cacheAllMapsInBackground() {
  if (browserPreferences.cacheMode !== 3 || !activeManifest || navigator.onLine === !1 || allMapsCacheController || allMapsCacheComplete || levelLoadingOrPlaying) return;
  let controller = new AbortController();
  allMapsCacheController = controller, cacheAllMapArchives({ manifest: activeManifest, fileUrl: gameUrl("file"), signal: controller.signal }).then(() => {
    allMapsCacheComplete = !0;
  }).catch((error) => {
    controller.signal.aborted || console.warn("[DOOM 3 cache] Background map caching paused:", error);
  }).finally(() => {
    allMapsCacheController === controller && (allMapsCacheController = null);
  });
}
document.addEventListener("doom3-loading-state", (event) => {
  event.detail?.loading && (levelLoadingOrPlaying = !0, allMapsCacheController?.abort());
});
document.addEventListener("doom3-menu-ready", () => {
  levelLoadingOrPlaying = !1, cacheAllMapsInBackground();
});
var pageTitle = "D3BFG.js";
document.addEventListener("doom3-account-changed", () => {
  let account = getCurrentAccount();
  pageTitle = account ? `${account.name} \xB7 D3BFG.js` : "D3BFG.js", document.title = pageTitle;
});
var titleElement = document.querySelector("title");
titleElement && new MutationObserver(() => {
  document.title !== pageTitle && (document.title = pageTitle);
}).observe(titleElement, { childList: !0, subtree: !0, characterData: !0 });
var workerHasReadySignal = !1, gameHasExited = !1, disposeBrowserControls, nativeInputReady = !1, gamePresented = !1, playButton = document.querySelector("#play-game"), gameLease = null, gameLeaseClosing = !1, offlineLease = !1, hasGameLease = () => offlineLease || gameLease?.readyState === WebSocket.OPEN;
async function acquireGameLease() {
  if (releaseGameLease(), gameLeaseClosing = !1, offlineLease = !0, offlineLease) return;
  if (navigator.onLine === !1 || isBootedOffline()) {
    assertOfflinePlaybackAllowed(), offlineLease = !0, console.info("[DOOM 3 BFG Web] Offline: skipping the account reservation for this session.");
    return;
  }
  offlineLease = !1;
  let url = new URL("/__session/game-instance", location.href);
  url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
  let socket = new WebSocket(url);
  gameLease = socket, await new Promise((resolve, reject) => {
    let acquired = !1, timer2 = window.setTimeout(() => {
      socket.close(), reject(new Error("Could not reserve this account. Reload to try again."));
    }, 15e3);
    socket.addEventListener("message", (event) => {
      let type = "";
      try {
        type = JSON.parse(String(event.data)).type;
      } catch {
        return;
      }
      type === "occupied" ? (window.clearTimeout(timer2), socket.close(), reject(new Error("This account is already playing in another browser or tab."))) : type === "acquired" && !acquired && (acquired = !0, window.clearTimeout(timer2), resolve());
    }), socket.addEventListener("close", (event) => {
      if (window.clearTimeout(timer2), gameLease === socket) {
        if (!acquired) {
          reject(new Error("Could not reserve this account. Reload to try again."));
          return;
        }
        if (!gameLeaseClosing) {
          if (event.code === 4001) {
            showGameExit(!0), setSaveSyncEnabled(!1), window.location.reload();
            return;
          }
          offlineLease = !0, gameLease = null, markBootedOffline(!0), setSaveSyncEnabled(!1), queueNativeNotice("Connection lost. Cached single-player play and local saves remain available.", !0);
        }
      }
    }), socket.addEventListener("error", () => {
      acquired || reject(new Error("Could not connect to the game server."));
    });
  });
}
function releaseGameLease() {
  offlineLease = !1, gameLeaseClosing = !0, gameLease?.close(), gameLease = null;
}
window.addEventListener("pagehide", releaseGameLease);
document.addEventListener("doom3-engine-stopped", releaseGameLease);
window.addEventListener("online", () => {
  isEngineStarted && !gameLease && acquireGameLease().catch((error) => {
    console.warn("[DOOM 3 BFG Web] The account reservation could not be restored yet:", error);
  });
});
var quarantinedKeys = /* @__PURE__ */ new Set(), finishNativeStartup = () => {
  nativeInputReady = gamePresented && document.documentElement.dataset.doom3InputReady === "1", !(gamePresented || gameHasExited) && (updateLoadingProgress(100, "Ready to play"), document.documentElement.dataset.doom3AwaitingPlay = "1", loadingOverlay.classList.add("hidden"), updateFullscreenGate(), playButton.focus({ preventScroll: !0 }));
};
function presentGame() {
  gamePresented = !0, cacheAllMapsInBackground(), document.documentElement.dataset.doom3AwaitingPlay = "0", document.documentElement.dataset.doom3InGame = "1", nativeInputReady = document.documentElement.dataset.doom3InputReady === "1", loadingOverlay.classList.add("hidden"), playButton.hidden = !0, disposeBrowserControls ??= installBrowserControls(canvas, {
    requireFullscreen: () => !localBrowserTesting && browserF11Active(),
    onError: (message) => console.warn("[DOOM 3 browser controls]", message)
  }), updateFullscreenGate(), canvas.focus({ preventScroll: !0 });
}
playButton.addEventListener("click", async () => {
  try {
    await enterGameFullscreen(), presentGame();
  } catch (error) {
    let message = document.getElementById("fullscreen-message");
    message && (message.textContent = `Could not enter full screen. ${String(error)}`);
  }
});
document.getElementById("fullscreen-windowed")?.addEventListener("click", () => {
  gamePresented || presentGame();
});
document.getElementById("fullscreen-enter")?.addEventListener("click", () => {
  gamePresented || enterGameFullscreen().then(updateFullscreenGate).catch((error) => {
    loadingDetail.textContent = String(error);
  });
});
window.doom3BeforeAccountLeave = flushSaveSync;
window.doom3AfterAccountDelete = () => {
  let account = getCurrentAccount();
  account && localStorage.setItem("doom3-deleted-account-v1", JSON.stringify({ id: account.id, owner: account.owner })), setSaveSyncEnabled(!1);
};
document.addEventListener("doom3-native-ready", finishNativeStartup);
document.addEventListener("doom3-loading-state", (event) => {
  let loading = event.detail?.loading;
  nativeInputReady = gamePresented && loading === !1;
});
var guardLoadingInput = (event) => {
  if (event.target instanceof Element && event.target.closest("#access-form, #account-dialog, #account-confirm")) {
    event.stopImmediatePropagation();
    return;
  }
  if (event.target === playAgainButton || event.target === playButton || event.target === document.getElementById("fullscreen-enter") || event.target === document.getElementById("fullscreen-windowed")) {
    event.type === "keydown" && quarantinedKeys.add(event.code), event.type === "keyup" && quarantinedKeys.delete(event.code), event.stopImmediatePropagation();
    return;
  }
  if (!(nativeInputReady && !quarantinedKeys.has(event.code) && (event.ctrlKey || event.altKey || event.metaKey || ["F5", "F11", "F12"].includes(event.key))) && (!nativeInputReady || quarantinedKeys.has(event.code))) {
    if (event.type === "keydown" && quarantinedKeys.add(event.code), event.type === "keyup" && !quarantinedKeys.delete(event.code))
      return;
    ["F5", "F11", "F12"].includes(event.key) || event.preventDefault(), event.stopImmediatePropagation();
  }
};
for (let type of ["keydown", "keyup", "keypress"]) window.addEventListener(type, guardLoadingInput, !0);
function showGameExit(crashed = !1) {
  gameHasExited || (gameHasExited = !0, document.dispatchEvent(new Event("doom3-engine-stopped")), document.documentElement.dataset.doom3AwaitingPlay = "0", playButton.hidden = !0, document.documentElement.dataset.doom3InGame = "0", nativeInputReady = !1, document.documentElement.dataset.doom3Exited = "1", document.documentElement.dataset.doom3InputReady = "0", document.documentElement.dataset.doom3RelativeMouse = "0", disposeBrowserControls?.(), disposeBrowserControls = void 0, document.pointerLockElement && document.exitPointerLock(), document.getElementById("fullscreen-gate")?.setAttribute("hidden", ""), loadingOverlay.classList.remove("hidden"), loadingProgressBar.parentElement?.setAttribute("hidden", ""), loadingStatus.textContent = crashed ? "The game stopped unexpectedly." : "Game closed", loadingDetail.textContent = "Play again to restart D3BFG.js.", playAgainButton.hidden = !1, playAgainButton.focus({ preventScroll: !0 }));
}
playAgainButton.addEventListener("click", () => {
  window.location.reload();
});
document.addEventListener("doom3-game-exit", () => {
  showGameExit(), window.parent !== window && window.setTimeout(() => window.parent.postMessage({ type: "doom-roam:quit" }, location.origin), 1500);
});
function updateLoadingProgress(percent, status, detail = "") {
  if (gameHasExited) return;
  let boundedPercent = Math.min(100, Math.max(0, percent));
  loadingProgressBar && (loadingProgressBar.style.width = `${boundedPercent}%`, loadingProgressBar.parentElement?.setAttribute("aria-valuenow", String(Math.round(boundedPercent))), loadingProgressBar.parentElement?.setAttribute("aria-valuetext", `${Math.round(boundedPercent)} percent. ${status}`)), loadingStatus && (loadingStatus.textContent = status), loadingDetail && (loadingDetail.textContent = detail);
}
function formatEta(seconds) {
  return !Number.isFinite(seconds) || seconds < 0 ? "Estimating time remaining" : seconds < 2 ? "Almost ready" : seconds < 60 ? `About ${Math.ceil(seconds)} seconds remaining` : `About ${Math.ceil(seconds / 60)} minutes remaining`;
}
function previousEngineStartupSeconds() {
  try {
    let saved = Number(localStorage.getItem("doom3-engine-startup-seconds"));
    return saved > 0 && saved < 300 ? saved : null;
  } catch {
    return null;
  }
}
function showLoadingError(message) {
  isEngineStarted || releaseGameLease(), gamePresented || (document.documentElement.dataset.doom3AwaitingPlay = "0", loadingOverlay.classList.remove("hidden"), document.getElementById("fullscreen-gate")?.setAttribute("hidden", "")), loadingError && (loadingError.textContent = message, loadingError.style.display = "block"), loadingStatus && (loadingStatus.textContent = "Could not start the game"), playAgainButton.textContent = "Try again", playAgainButton.hidden = !1;
}
function formatBytes(bytes) {
  return bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : bytes < 1024 * 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
function isMapArchive(relPath) {
  let normalized = relPath.replace(/\\/g, "/").toLowerCase();
  return /^(base|d3xp|d3le)\/maps\//.test(normalized) && normalized.endsWith(".resources");
}
function isPermanentBootAsset(relPath) {
  let normalized = relPath.replace(/\\/g, "/").toLowerCase();
  return isMapArchive(normalized) ? !1 : /^base\/(?:wads\/.*\.wad|doomclassic\/)/i.test(normalized) ? !0 : browserPreferences.cacheMode === 3 || !/^(base|d3xp|d3le)\/(?:video|sound\/VO\/video)\/.*\.bik$/i.test(relPath.replace(/\\/g, "/"));
}
var opfsRootHandle = null, discoveredMapArchiveNames = /* @__PURE__ */ new Set(), MANIFEST_CACHE_KEY = "doom3-manifest-cache-v1";
function readCachedManifest() {
  try {
    let raw = localStorage.getItem(MANIFEST_CACHE_KEY);
    if (!raw) return null;
    let parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.files) || typeof parsed.manifestEtag != "string") return null;
    let files = parsed.files.filter((entry) => entry && typeof entry.path == "string" && entry.path.length > 0 && entry.path.length <= 512 && Number.isSafeInteger(entry.size) && entry.size >= 0 && typeof entry.etag == "string");
    return files.length ? { manifestEtag: parsed.manifestEtag, files } : null;
  } catch {
    return null;
  }
}
function writeCachedManifest(manifest2) {
  try {
    let cache = {
      manifestEtag: typeof manifest2.manifestEtag == "string" ? manifest2.manifestEtag : "",
      files: manifest2.files.map(({ path, size, etag }) => ({ path, size, etag }))
    };
    localStorage.setItem(MANIFEST_CACHE_KEY, JSON.stringify(cache));
  } catch {
  }
}
function looksLikeNetworkFailure(error) {
  if (navigator.onLine === !1) return !0;
  let message = error instanceof Error ? error.message : String(error);
  return /failed to fetch|networkerror|load failed|network request failed|err_internet|err_network|offline|fetch failed|timed out|timeout|aborted/i.test(message);
}
async function syncAssetsToOpfs() {
  if (updateLoadingProgress(0, "Checking browser storage..."), navigator.storage && navigator.storage.estimate)
    try {
      let estimate = await navigator.storage.estimate(), quota = estimate.quota ?? 0, usage = estimate.usage ?? 0, available = quota - usage;
      console.log(`[DOOM 3 BFG Web] Storage estimate: ${formatBytes(usage)} used of ${formatBytes(quota)} (${formatBytes(available)} available)`);
    } catch (e) {
      console.warn("[DOOM 3 BFG Web] Storage quota estimation failed:", e);
    }
  updateLoadingProgress(5, "Fetching asset manifest from private server...");
  let manifestUrl = gameUrl("manifest"), manifest2 = null, offlineBoot = !1;
  try {
    let resp = null;
    try {
      if (resp = await fetch(manifestUrl, { method: "GET", cache: "no-store", signal: AbortSignal.timeout(5e3) }), resp.status >= 500) throw new TypeError("Failed to fetch the game manifest: server unavailable");
    } catch (networkError) {
      let cached = readCachedManifest();
      if (!cached || !looksLikeNetworkFailure(networkError)) throw networkError;
      console.warn("[DOOM 3 BFG Web] Asset manifest unreachable; using the cached manifest for an offline boot."), manifest2 = { gameDir: "", manifestEtag: cached.manifestEtag, files: cached.files }, offlineBoot = !0, markBootedOffline(!0), assertOfflinePlaybackAllowed();
    }
    if (!manifest2) {
      if (!resp) throw new Error("The asset manifest could not be requested.");
      if (!resp.ok)
        throw new Error(`Manifest fetch failed with status ${resp.status} (${resp.statusText})`);
      let parsed = await resp.json();
      if (!parsed || !Array.isArray(parsed.files))
        throw new Error("The asset manifest response was malformed.");
      manifest2 = parsed, writeCachedManifest(manifest2), markBootedOffline(navigator.onLine === !1), navigator.onLine === !1 && assertOfflinePlaybackAllowed();
    }
  } catch (err) {
    let msg = err instanceof Error ? err.message : String(err);
    throw looksLikeNetworkFailure(err) ? (markBootedOffline(!0), new Error("This device is offline and no complete cached copy of the game is available yet. Connect to the internet and reload.")) : new Error(`Cannot connect to game server: ${msg}`);
  }
  if (!manifest2)
    throw new Error("Cannot connect to game server: no asset manifest is available.");
  discoveredMapArchiveNames = /* @__PURE__ */ new Set(), activeManifest = manifest2;
  for (let entry of manifest2.files) {
    let normalizedPath = entry.path.replace(/\\/g, "/").toLowerCase();
    if (!isMapArchive(normalizedPath)) continue;
    let mapName = normalizedPath.slice(normalizedPath.lastIndexOf("/") + 1).slice(0, -10);
    /^[a-z0-9_]+$/.test(mapName) && discoveredMapArchiveNames.add(mapName);
  }
  let bootEntries = manifest2.files.filter((entry) => isPermanentBootAsset(entry.path));
  if (console.log(`[DOOM 3 BFG Web] Manifest total entries: ${manifest2.files.length}; boot entries to sync: ${bootEntries.length}`), browserPreferences.cacheMode === 0) {
    let downloaded = 0, total = bootEntries.reduce((sum, entry) => sum + entry.size, 0), started = performance.now(), files = [];
    for (let entry of bootEntries) {
      let response = await fetch(`${gameUrl("file")}?path=${encodeURIComponent(entry.path)}`, { cache: "no-store" });
      if (!response.ok || !response.body) throw new Error(`Could not download ${entry.path} (${response.status}).`);
      let fileBytes = 0, stream = response.body.pipeThrough(new TransformStream({
        transform(chunk, controller) {
          if (fileBytes += chunk.byteLength, downloaded += chunk.byteLength, fileBytes > entry.size) throw new Error(`Invalid file size: ${entry.path}`);
          controller.enqueue(chunk);
          let rate = downloaded / Math.max(1e-3, (performance.now() - started) / 1e3);
          updateLoadingProgress(
            10 + 80 * downloaded / total,
            "Downloading game assets",
            `${formatBytes(downloaded)} / ${formatBytes(total)} \xB7 ${formatEta((total - downloaded) / rate)}`
          );
        }
      })), blob = await new Response(stream).blob();
      if (fileBytes !== entry.size) throw new Error(`Incomplete game file: ${entry.path}`);
      files.push({ relativePath: entry.path, file: new File([blob], entry.path.split("/").pop()) });
    }
    return files;
  }
  opfsRootHandle = await getOpfsRoot();
  let permRoot = await getOpfsSubdir(opfsRootHandle, OPFS_PERM_DIR, !0), storedMeta = await readStoredMeta(permRoot) || {
    manifestEtag: "",
    files: {}
  }, bootManifestPathSet = /* @__PURE__ */ new Set();
  for (let entry of bootEntries)
    bootManifestPathSet.add(entry.path);
  let stalePaths = [];
  for (let cachedPath of Object.keys(storedMeta.files))
    bootManifestPathSet.has(cachedPath) || stalePaths.push(cachedPath);
  if (stalePaths.length > 0) {
    console.log(`[DOOM 3 BFG Web] Pruning ${stalePaths.length} stale/removed files from permanent OPFS...`);
    for (let stalePath of stalePaths) {
      try {
        await deleteOpfsFile(permRoot, stalePath);
      } catch (e) {
        console.warn(`[DOOM 3 BFG Web] Failed to remove stale OPFS file ${stalePath}:`, e);
      }
      delete storedMeta.files[stalePath];
    }
    await writeStoredMeta(permRoot, storedMeta);
  }
  updateLoadingProgress(8, "Verifying cached assets in storage...");
  let filesToDownload = [], totalBytesToDownload = 0, totalBootBytes = 0;
  for (let entry of bootEntries) {
    totalBootBytes += entry.size;
    let existing = storedMeta.files[entry.path];
    if (!existing) {
      filesToDownload.push(entry), totalBytesToDownload += entry.size;
      continue;
    }
    let expectedSize = offlineBoot ? existing.size : entry.size;
    if (!offlineBoot && (existing.etag !== entry.etag || existing.size !== entry.size)) {
      filesToDownload.push(entry), totalBytesToDownload += entry.size;
      continue;
    }
    await verifyOpfsFileExistsAndSize(permRoot, entry.path, expectedSize) || (filesToDownload.push(entry), totalBytesToDownload += entry.size);
  }
  if (offlineBoot && filesToDownload.length > 0)
    throw new Error(
      `This device is offline and ${filesToDownload.length} required game file${filesToDownload.length === 1 ? " is" : "s are"} not cached yet. Connect to the internet and reload.`
    );
  if (navigator.storage && navigator.storage.estimate && filesToDownload.length > 0)
    try {
      let estimate = await navigator.storage.estimate(), quota = estimate.quota ?? 0, usage = estimate.usage ?? 0, available = quota - usage;
      if (quota > 0 && available < totalBytesToDownload)
        throw new Error(
          `Insufficient disk space in browser quota: Need ${formatBytes(totalBytesToDownload)}, but only ${formatBytes(available)} available.`
        );
    } catch (err) {
      if (err instanceof Error && err.message.includes("Insufficient disk space"))
        throw err;
    }
  if (filesToDownload.length === 0)
    updateLoadingProgress(90, "Game assets ready", `${formatBytes(totalBootBytes)} cached`);
  else {
    console.log(
      `[DOOM 3 BFG Web] Synchronizing ${filesToDownload.length} boot files (${formatBytes(totalBytesToDownload)}) to permanent OPFS cache...`
    );
    let downloadConcurrency = Math.min(8, filesToDownload.length), downloadController = new AbortController(), nextFileIndex = 0, activeDownloads = 0, completedFiles = 0, downloadedBytes = 0, metadataWriteQueue = Promise.resolve(), downloadStartedAt = performance.now(), persistMetadata = () => (metadataWriteQueue = metadataWriteQueue.then(() => writeStoredMeta(permRoot, storedMeta)), metadataWriteQueue), reportDownloadProgress = (_activePath = "") => {
      let byteProgress = totalBytesToDownload > 0 ? downloadedBytes / totalBytesToDownload : 1, percent = Math.min(90, Math.floor(10 + byteProgress * 80)), elapsedSeconds = Math.max(1e-3, (performance.now() - downloadStartedAt) / 1e3), rate = downloadedBytes / elapsedSeconds, startupSeconds = previousEngineStartupSeconds(), eta = downloadedBytes > 0 && elapsedSeconds >= 1 ? formatEta((totalBytesToDownload - downloadedBytes) / rate + (startupSeconds ?? 0)) : "Estimating time remaining", detail = [
        `${formatBytes(downloadedBytes)} / ${formatBytes(totalBytesToDownload)}`,
        `${formatBytes(rate)}/s`,
        startupSeconds === null ? `${eta} for download` : eta
      ].filter(Boolean).join(" \xB7 ");
      updateLoadingProgress(
        percent,
        "Downloading game assets",
        detail
      );
    }, downloadNextFile = async () => {
      for (; nextFileIndex < filesToDownload.length; ) {
        let fileIndex = nextFileIndex++, fileEntry = filesToDownload[fileIndex];
        activeDownloads++, reportDownloadProgress(fileEntry.path);
        try {
          let downloadUrl = `${gameUrl("file")}?path=${encodeURIComponent(fileEntry.path)}`, maxAttempts = 3;
          for (let attempt = 1; ; attempt++) {
            let attemptBytes = 0;
            try {
              await streamFileToOpfs(
                permRoot,
                fileEntry.path,
                downloadUrl,
                (chunkLength) => {
                  downloadedBytes += chunkLength, attemptBytes += chunkLength, reportDownloadProgress(fileEntry.path);
                },
                downloadController.signal
              );
              break;
            } catch (downloadError) {
              if (downloadedBytes -= attemptBytes, reportDownloadProgress(fileEntry.path), attempt >= maxAttempts || downloadController.signal.aborted)
                throw downloadError;
              console.warn(
                `[DOOM 3 BFG Web] Retrying ${fileEntry.path} (attempt ${attempt + 1}/${maxAttempts}) after: ${downloadError instanceof Error ? downloadError.message : String(downloadError)}`
              ), await new Promise((resolve) => window.setTimeout(resolve, 250 * attempt));
            }
          }
          storedMeta.files[fileEntry.path] = {
            etag: fileEntry.etag,
            size: fileEntry.size
          }, completedFiles++, (completedFiles % 20 === 0 || completedFiles === filesToDownload.length) && await persistMetadata(), reportDownloadProgress(fileEntry.path);
        } catch (error) {
          throw downloadController.abort(), error;
        } finally {
          activeDownloads--;
        }
      }
    }, workers = Array.from({ length: downloadConcurrency }, () => downloadNextFile());
    try {
      await Promise.all(workers);
    } catch (error) {
      downloadController.abort(), await Promise.allSettled(workers);
      try {
        await metadataWriteQueue;
      } catch {
      }
      throw error;
    }
    storedMeta.manifestEtag = manifest2.manifestEtag, await writeStoredMeta(permRoot, storedMeta);
  }
  updateLoadingProgress(92, "Loading cached file handles for engine mount...");
  let opfsBootFiles = await collectOpfsFiles(permRoot, "", bootManifestPathSet), stagedFiles = [];
  for (let item of opfsBootFiles) {
    let normalized = item.relativePath.replace(/\\/g, "/").replace(/^\/+/, ""), parts = normalized.split("/"), relativePath = normalized;
    parts.length >= 2 && parts[0].toLowerCase() !== "base" && parts[1].toLowerCase() === "base" && (relativePath = parts.slice(1).join("/")), stagedFiles.push({
      file: item.file,
      relativePath
    });
  }
  return stagedFiles;
}
function isSharedMemorySupported() {
  return typeof window < "u" && window.crossOriginIsolated === !0 && typeof SharedArrayBuffer < "u";
}
async function probeEngineModule() {
  let engineRoot = new URL("./engine-worker/", window.location.href), workerEngineUrl = new URL("doom3_bfg_web.js", engineRoot), buildResponse = await fetch(new URL("build-info.json", engineRoot), { cache: "no-store", signal: AbortSignal.timeout(6e3) });
  if (buildResponse.ok && buildResponse.headers.get("content-type")?.includes("application/json")) {
    let build = await buildResponse.json();
    if (build.format !== 1 || !/^[a-f0-9]{24}$/.test(build.version ?? "") || build.modulePath !== `${build.version}/doom3_bfg_web.js`)
      throw new Error("The engine build manifest is invalid. Reload after the build finishes.");
    workerEngineUrl = new URL(build.modulePath, engineRoot), document.documentElement.dataset.doom3Build = build.version, console.info("[DOOM 3 build]", { version: build.version, renderer: "WebGL 2", engine: workerEngineUrl.href, browser: navigator.userAgent }), workerHasReadySignal = build.workerReadySignal === !0;
  } else if (buildResponse.status !== 404 && !buildResponse.headers.get("content-type")?.includes("text/html"))
    throw new Error(`Could not read the engine build manifest (${buildResponse.status}).`);
  try {
    if ((await fetch(workerEngineUrl, { method: "HEAD" })).ok)
      return workerEngineUrl;
  } catch {
  }
  throw new Error("Worker engine WebAssembly/JS module was not found at public engine-worker URL.");
}
function getDevelopmentMapArgument() {
  if (!isDevelopmentBuild) return null;
  let requestedMap = new URLSearchParams(window.location.search).get("devmap")?.toLowerCase();
  return requestedMap ? !/^[a-z0-9_]+$/.test(requestedMap) || !discoveredMapArchiveNames.has(requestedMap) ? (console.warn(`[DOOM 3 BFG Web] Ignoring unknown development map shortcut: ${requestedMap}`), null) : `game/${requestedMap}` : null;
}
function isDevelopmentFlatRenderRequested() {
  return isDevelopmentBuild ? new URLSearchParams(window.location.search).get("devflat") === "1" : !1;
}
function getDevelopmentRenderMode() {
  if (!isDevelopmentBuild || !new URLSearchParams(window.location.search).has("devmap"))
    return null;
  let requestedMode = new URLSearchParams(window.location.search).get("devrender");
  return requestedMode === "ambient" || requestedMode === "interactions" || requestedMode === "interactions-depth" || requestedMode === "interactions-stencil" || requestedMode === "interactions-bounds" || requestedMode === "interactions-lequal" || requestedMode === "interactions-matrix" || requestedMode === "motion-blur-off" || requestedMode === "pixels" || requestedMode === "skip-post-process" ? requestedMode : (requestedMode && console.warn(`[DOOM 3 BFG Web] Ignoring unknown renderer diagnostic: ${requestedMode}`), null);
}
var isEngineStarted = !1, engineLaunchFn = null, browserNavigationKeys = /* @__PURE__ */ new Set([
  "Tab",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "PageUp",
  "PageDown",
  "Home",
  "End"
]);
function isGameCanvasFocused() {
  return !!(canvas && (document.activeElement === canvas || document.pointerLockElement === canvas));
}
document.addEventListener("keydown", (event) => {
  !isGameCanvasFocused() || event.ctrlKey || event.altKey || event.metaKey || browserNavigationKeys.has(event.key) && event.preventDefault();
}, !0);
document.addEventListener("wheel", (event) => {
  isGameCanvasFocused() && event.preventDefault();
}, { capture: !0, passive: !1 });
document.addEventListener("contextmenu", (event) => {
  isGameCanvasFocused() && event.preventDefault();
}, !0);
document.addEventListener("pointerlockchange", () => {
  if (document.documentElement.dataset.doom3Exited === "1") {
    canvas && document.pointerLockElement === canvas && document.exitPointerLock();
    return;
  }
  canvas && document.pointerLockElement === canvas && canvas.focus({ preventScroll: !0 });
});
function sizeCanvasForViewport() {
  if (!canvas) return;
  publishDisplaySize();
  let width = Atomics.load(browserDisplayState, 1), height = Atomics.load(browserDisplayState, 2);
  (canvas.width !== width || canvas.height !== height) && (canvas.width = width, canvas.height = height);
}
async function main() {
  if (window.parent !== window && window.parent.postMessage({ type: "doom-roam:isolated", isolated: window.crossOriginIsolated }, location.origin), !canvas) {
    showLoadingError("Fatal: Canvas element #canvas not found in DOM.");
    return;
  }
  let offlineShellReady = initializeOfflineShell(), serverDefaultsReady = applyServerBrowserDefaults();
  try {
    await applyPendingAccountRemoval(), await applyPendingAssetClear(), await requirePrivateAccess(), await serverDefaultsReady, isBootedOffline() && assertOfflinePlaybackAllowed(), await acquireGameLease(), getCurrentAccount() && (browserPreferences.persistSaves = 1), updateFullscreenGate();
  } catch (error) {
    showLoadingError(error instanceof Error ? error.message : String(error));
    return;
  }
  let accountAtBoot = getCurrentAccount()?.id;
  accountAtBoot && window.setInterval(async () => {
    try {
      let response = await fetch("/__session/status", { cache: "no-store", credentials: "same-origin" });
      if (!response.ok) return;
      let state = await response.json();
      (!state.authenticated || state.user?.id !== accountAtBoot) && (setSaveSyncEnabled(!1), showGameExit(), window.location.reload());
    } catch {
    }
  }, 3e4);
  try {
    let account = getCurrentAccount();
    account && await prepareSaveSync(!0, account.id, account.owner);
  } catch (error) {
    setSaveSyncEnabled(!1), looksLikeNetworkFailure(error) && markBootedOffline(!0), console.warn("[DOOM 3 BFG Web] Save sync unavailable; continuing with local saves.", error), document.dispatchEvent(new CustomEvent("doom3-sync-status", {
      detail: error instanceof Error ? `Using local saves: ${error.message}` : "Save sync is unavailable; local saves are kept."
    })), looksLikeNetworkFailure(error) || queueNativeNotice("Save sync is unavailable. Local saves are being used.");
  }
  if (!isSharedMemorySupported()) {
    fetch(location.href, { method: "HEAD", cache: "no-store", credentials: "same-origin" }).then((response) => {
      let message = "[BFG Engine Error] Browser isolation preflight " + JSON.stringify({
        isolated: window.crossOriginIsolated,
        sharedArrayBuffer: typeof SharedArrayBuffer,
        secureContext: window.isSecureContext,
        topLevel: window === window.top,
        coop: response.headers.get("cross-origin-opener-policy"),
        coep: response.headers.get("cross-origin-embedder-policy"),
        permissions: response.headers.get("permissions-policy")
      });
      return console.error(message), noTrace({ method: "POST", headers: { "Content-Type": "text/plain" }, body: message, keepalive: !0 });
    }).catch(() => {
    }), showLoadingError(
      `Cross-origin isolation is not active in this browser context (window.crossOriginIsolated is false or SharedArrayBuffer is unavailable).

DOOM 3 BFG Web requires cross-origin isolation so the pthread engine worker can access shared memory and mount game archives via WORKERFS.

Open the HTTPS game address directly in a new tab. Required server headers:
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp

Browser status: secure=${window.isSecureContext}, isolated=${window.crossOriginIsolated}, SharedArrayBuffer=${typeof SharedArrayBuffer}, top-level=${window === window.top}.

If only Chrome fails, open the HTTPS address directly in a new tab and try a clean Chrome profile or a window without extensions. Managed-browser policies can also disable shared memory. Server diagnostics now record the isolation headers seen by this browser. No isolation or security setting is bypassed.`
    );
    return;
  }
  let storage = navigator.storage, storagePersist = storage?.persist?.bind(storage), storagePersisted = storage?.persisted?.bind(storage);
  !storagePersist || !storagePersisted ? console.warn("[DOOM 3 BFG Web] Persistent browser storage is unsupported; saved games may be evicted by the browser.") : storagePersisted().then((alreadyPersistent) => alreadyPersistent ? (console.info("[DOOM 3 BFG Web] Browser storage is already persistent."), !0) : storagePersist().then((granted) => (granted ? console.info("[DOOM 3 BFG Web] Browser granted persistent storage; saved games are less likely to be evicted.") : console.warn("[DOOM 3 BFG Web] Browser denied persistent storage; saves can still work, but may be evicted."), granted))).catch((storageError) => {
    console.warn("[DOOM 3 BFG Web] Persistent storage request failed; saves may be evicted:", storageError);
  });
  let workerEngineUrl;
  try {
    workerEngineUrl = await probeEngineModule(), offlineShellReady.then(() => prepareOfflineEngine(workerEngineUrl));
  } catch (err) {
    let msg = err instanceof Error ? err.message : String(err);
    showLoadingError(`Engine module error: ${msg}`);
    return;
  }
  try {
    let gl = document.createElement("canvas").getContext("webgl2");
    gl ? gl.getExtension("WEBGL_lose_context")?.loseContext() : console.warn("[DOOM 3 BFG Web] WebGL 2 diagnostic check returned null on off-screen probe canvas.");
  } catch (err) {
    console.warn("[DOOM 3 BFG Web] WebGL 2 diagnostic error:", err);
  }
  let stagedFiles = [];
  try {
    await holdAssetCacheLease(), stagedFiles = await syncAssetsToOpfs();
  } catch (err) {
    let msg = err instanceof Error ? err.message : String(err);
    showLoadingError(`Asset synchronization error: ${msg}`);
    return;
  }
  updateLoadingProgress(95, "Validating game boot archives...");
  let validation = validateGameData(stagedFiles);
  if (!validation.isValid) {
    let issues = validation.issues.join(`
`);
    showLoadingError(`Game archive validation failed:
${issues}`);
    return;
  }
  updateLoadingProgress(
    96,
    "Starting D3BFG.js",
    previousEngineStartupSeconds() === null ? "Preparing the engine\u2026" : formatEta(previousEngineStartupSeconds())
  ), engineLaunchFn = async () => {
    if (isEngineStarted || gameHasExited || !hasGameLease() || (sizeCanvasForViewport(), canvas.focus({ preventScroll: !0 }), isEngineStarted = !0, await waitForDisplayCadence(), gameHasExited || !hasGameLease())) return;
    console.log(
      `[DOOM 3 BFG Web] Initializing worker pthread engine with ${stagedFiles.length} boot OPFS files...`
    );
    let engineArguments = [
      "+set",
      "r_fullscreen",
      String(Atomics.load(browserDisplayState, 3)),
      "+set",
      "r_windowWidth",
      String(Atomics.load(browserDisplayState, 1)),
      "+set",
      "r_windowHeight",
      String(Atomics.load(browserDisplayState, 2)),
      "+set",
      "fs_basepath",
      "/doom3_game_data",
      "+set",
      "fs_savepath",
      getCurrentAccount() ? accountSavePath(getCurrentAccount().id) : "/doom3_save_data",
      "+set",
      "web_developerMenu",
      String(browserPreferences.developerMenu),
      "+set",
      "g_webSkipCinematics",
      String(browserPreferences.skipIntro),
      "+set",
      "com_allowConsole",
      String(browserPreferences.enableConsole),
      "+set",
      "stereoRender_enable",
      "0",
      "+set",
      "com_showFPS",
      "0"
    ];
    engineArguments.push("+set", "com_engineHz", String(window.doom3BrowserBridge.getNumber("startupFrameRateCap")));
    let profileName = getCurrentAccount()?.name || localStorage.getItem("doom3-profile-name-v1");
    profileName && /^[^\x00-\x1f\x7f|]{1,48}$/.test(profileName) && engineArguments.push("+set", "ui_name", profileName);
    let developmentMap = getDevelopmentMapArgument();
    if (developmentMap) {
      engineArguments.push("+set", "com_webDiagnostics", "1"), engineArguments.push("+set", "r_webPortDrawTrace", "1", "+set", "r_webPortBufferTrace", "1"), console.info("[DOOM 3 BFG Web] Development diagnostics: trace WebGL draws and streaming-buffer map, flush, and unmap calls."), isDevelopmentFlatRenderRequested() && (engineArguments.push("+set", "r_webPortFlatTrace", "1"), console.info("[DOOM 3 BFG Web] Development magenta opaque-surface diagnostic enabled."));
      let renderMode = getDevelopmentRenderMode();
      if (renderMode === "pixels")
        engineArguments.push("+set", "r_webPortPassTrace", "1"), console.info("[DOOM 3 BFG Web] Renderer diagnostic: sample scene output after each render pass.");
      else if (renderMode === "ambient")
        engineArguments.push("+set", "r_webPortPassTrace", "1", "+set", "r_skipInteractions", "1", "+set", "r_skipAmbient", "0"), console.info("[DOOM 3 BFG Web] Renderer diagnostic: ambient/material pass only.");
      else if (renderMode === "interactions")
        engineArguments.push("+set", "r_webPortPassTrace", "1", "+set", "r_webPortBypassInteractionDepthStencil", "1", "+set", "r_skipInteractions", "0", "+set", "r_skipAmbient", "1"), console.info("[DOOM 3 BFG Web] Renderer diagnostic: light interactions only, bypassing depth/stencil tests.");
      else if (renderMode === "skip-post-process")
        engineArguments.push("+set", "r_skipPostProcess", "1"), console.info("[DOOM 3 BFG Web] Renderer diagnostic: skip post-process rendering.");
      else if (renderMode === "motion-blur-off")
        engineArguments.push("+set", "r_motionBlur", "0"), console.info("[DOOM 3 BFG Web] Renderer diagnostic: motion blur disabled.");
      else if (renderMode === "interactions-depth" || renderMode === "interactions-stencil" || renderMode === "interactions-bounds" || renderMode === "interactions-lequal" || renderMode === "interactions-matrix") {
        let isolationMode = {
          "interactions-depth": "1",
          "interactions-stencil": "2",
          "interactions-bounds": "3",
          "interactions-lequal": "4",
          "interactions-matrix": "-1"
        }[renderMode];
        engineArguments.push(
          "+set",
          "r_webPortPassTrace",
          "1",
          "+set",
          "r_webPortInteractionIsolationMode",
          isolationMode,
          "+set",
          "r_skipInteractions",
          "0"
        ), renderMode === "interactions-matrix" ? console.info("[DOOM 3 BFG Web] Renderer diagnostic: capture full scene while cycling normal, depth, stencil, bounds, and LEQUAL modes across five frames.") : (engineArguments.push("+set", "r_skipAmbient", "1"), console.info(`[DOOM 3 BFG Web] Renderer diagnostic: light interactions only; isolation mode ${isolationMode}.`));
      }
      engineArguments.push("+set", "com_smp", "0", "+map", developmentMap), console.info("[DOOM 3 BFG Web] Development diagnostic: com_smp=0 for map-startup isolation."), console.info(`[DOOM 3 BFG Web] Development auto-launch map: ${developmentMap}`);
    }
    try {
      let abortReported = !1, crashBreadcrumbs = [], rememberBreadcrumb = (line) => {
        line && (crashBreadcrumbs.push(line.length > 160 ? line.slice(0, 160) : line), crashBreadcrumbs.length > 24 && crashBreadcrumbs.shift());
      }, engineStartupStartedAt = performance.now(), engineModule = await import(
        /* @vite-ignore */
        workerEngineUrl.href
      );
      if (!engineModule.default)
        throw new Error("Emscripten module factory was not exported by the loaded script.");
      if (gameHasExited || !hasGameLease()) return;
      let maxBufferTraceEvents = 512, maxRuntimeTraceBatchBytes = 3e3, runtimeTraceQueue = [], runtimeTraceBytes = 0, bufferTraceEvents = 0, runtimeTraceTimer, runtimeTracePersistence = Promise.resolve(), productionTraceEvents = 0, fatalTraceKeys = /* @__PURE__ */ new Set(), postRuntimeTrace = (body) => {
        runtimeTracePersistence = runtimeTracePersistence.then(() => noTrace({
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body,
          keepalive: !0
        })).then(() => {
        }).catch(() => {
        });
      }, flushRuntimeTrace = () => {
        if (runtimeTraceTimer !== void 0 && (window.clearTimeout(runtimeTraceTimer), runtimeTraceTimer = void 0), runtimeTraceQueue.length === 0) return;
        let batch = runtimeTraceQueue.join(`
`);
        runtimeTraceQueue.length = 0, runtimeTraceBytes = 0, postRuntimeTrace(batch);
      }, queueRuntimeTrace = (line) => {
        let lineBytes = new TextEncoder().encode(line).byteLength;
        if (lineBytes > maxRuntimeTraceBatchBytes) {
          flushRuntimeTrace(), postRuntimeTrace(line);
          return;
        }
        let separatorBytes = runtimeTraceQueue.length === 0 ? 0 : 1;
        runtimeTraceBytes + lineBytes + separatorBytes > maxRuntimeTraceBatchBytes && flushRuntimeTrace(), runtimeTraceQueue.push(line), runtimeTraceBytes += lineBytes + (runtimeTraceQueue.length === 1 ? 0 : 1), line.includes("[web-port backend]") || runtimeTraceBytes >= 2400 || runtimeTraceQueue.length >= 16 ? flushRuntimeTrace() : runtimeTraceTimer === void 0 && (runtimeTraceTimer = window.setTimeout(flushRuntimeTrace, 250));
      }, reportRuntimeTrace = (values) => {
        let line = values.map((value) => String(value)).join(" ");
        if (!isDevelopmentBuild) {
          let fatal = /^\[BFG Engine (?:Error|Abort)\]/.test(line);
          if (!fatal && (!/^\[(?:web-port (?:map|menu|session)|physics|snapshot)\]/.test(line) || productionTraceEvents++ >= 128)) return;
          if (fatal) {
            let key = line.includes("emscripten_proxy_async failed") ? "secondary-proxy-assertion" : line.slice(0, 300);
            if (fatalTraceKeys.has(key) || fatalTraceKeys.size >= 8) return;
            fatalTraceKeys.add(key);
            let context = crashBreadcrumbs.join(" || ");
            queueRuntimeTrace(`[BFG Engine Crash] ${line.slice(0, 2200)} || Recent engine log: ${context.slice(-1200)}`.slice(0, 3500)), crashBreadcrumbs.length = 0, flushRuntimeTrace();
            return;
          }
          queueRuntimeTrace(line.slice(0, 1024));
          return;
        }
        if (line.includes("[web-port buffer]")) {
          bufferTraceEvents < maxBufferTraceEvents && (bufferTraceEvents++, queueRuntimeTrace(line));
          return;
        }
        // Keep session-wait diagnostics alongside startup and map traces.
        !line.includes("[web-port session]") && !line.includes("[web-port frame]") && !line.includes("[web-port startup]") && !line.includes("[web-port map]") && !line.includes("[web-port image]") && !line.includes("[web-port render]") && !line.includes("[web-port backend]") && !line.includes("[web-port lighting]") && !line.includes("[web-port ambient]") && !line.includes("[web-port memory]") && !line.includes("[web loading label]") && !line.includes("[web profile trace]") && !line.includes("[BFG Engine Error]") && !line.includes("[BFG Engine Abort]") || queueRuntimeTrace(line);
      };
      window.addEventListener("error", (event) => {
        reportRuntimeTrace(["[BFG Engine Error]", String(event.error?.stack || event.message || "Unhandled browser error").replace(/\r?\n/g, " | ")]), /RuntimeError|worker sent an error|emscripten_proxy_async failed/.test(String(event.error?.stack || event.message)) && showGameExit(!0);
      }), window.addEventListener("unhandledrejection", (event) => reportRuntimeTrace(["[BFG Engine Error]", String(event.reason)]));
      let finishWorkerReady = () => {
      }, failWorkerReady = () => {
      }, workerReadyTimeout, workerReady = new Promise((resolve, reject) => {
        finishWorkerReady = resolve, failWorkerReady = reject, workerHasReadySignal ? workerReadyTimeout = window.setTimeout(() => reject(new Error("The game worker did not finish mounting assets and saved games. Reload to try again.")), 9e4) : resolve();
      });
      workerReady.catch(() => {
      });
      let [engineInstance] = await Promise.all([engineModule.default({
        canvas,
        stagedFiles,
        browserDisplayState,
        mapStaging: {
          // Keep the handoff compatible while an older worker is still cached
          // during a development rebuild. New workers stage maps in memory.
          sessionId: `session_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          manifestUrl: gameUrl("manifest"),
          fileUrl: gameUrl("file"),
          diagnosticsUrl: void 0,
          cacheMode: browserPreferences.cacheMode,
          persistSaves: browserPreferences.persistSaves === 1
        },
        arguments: engineArguments,
        onGameWorkerReady: () => finishWorkerReady(),
        print: (...values) => {
          let line = values.map((value) => String(value)).join(" ");
          !line.includes("[web-port thread] wait begin") && !line.includes("[web-port thread] wait end") && (console.log("[BFG Engine]", ...values), rememberBreadcrumb(line), reportRuntimeTrace(/^(?:ERROR:|Sys_Error:)/.test(line) ? ["[BFG Engine Error]", line] : values));
        },
        printErr: (...values) => {
          let line = values.map((value) => String(value)).join(" ");
          abortReported && (line.includes("Aborted(") || line.includes("null function or function signature mismatch")) || (console.error("[BFG Engine Error]", ...values), reportRuntimeTrace(["[BFG Engine Error]", ...values])), /pthread exception:|worker sent an error|RuntimeError:|emscripten_proxy_async failed/.test(line) && showGameExit(!0);
        },
        onAbort: (reason) => {
          failWorkerReady(new Error(String(reason))), console.error("[BFG Engine Abort]", reason), abortReported || (abortReported = !0, reportRuntimeTrace(["[BFG Engine Abort]", String(reason)])), showGameExit(!0);
        },
        onExit: (status) => {
          failWorkerReady(new Error(`The game exited before startup completed (${status}).`)), showGameExit(status !== 0);
        }
      }), workerReady]).finally(() => {
        workerReadyTimeout !== void 0 && window.clearTimeout(workerReadyTimeout);
      });
      if (gameHasExited) return;
      let reportRuntimeMemory = (phase) => {
        if (!isDevelopmentBuild) return;
        let jsMemory = performance.memory, snapshot = {
          phase,
          pageUptimeMs: Math.round(performance.now()),
          jsUsedHeapBytes: jsMemory?.usedJSHeapSize,
          jsTotalHeapBytes: jsMemory?.totalJSHeapSize,
          jsHeapLimitBytes: jsMemory?.jsHeapSizeLimit
        }, line = `[web-port memory] ${JSON.stringify(snapshot)}`;
        console.info(line), reportRuntimeTrace([line]);
      };
      isDevelopmentBuild && (window.__DOOM3_BFG_ENGINE__ = engineInstance), reportRuntimeMemory("engine-ready");
      let memorySampleTimer = isDevelopmentBuild ? window.setInterval(() => reportRuntimeMemory("periodic"), 1e4) : void 0;
      updateLoadingProgress(98, "Starting D3BFG.js", "Preparing the native game\u2026"), document.documentElement.dataset.doom3NativeReady === "1" && finishNativeStartup();
      try {
        localStorage.setItem("doom3-engine-startup-seconds", String((performance.now() - engineStartupStartedAt) / 1e3));
      } catch {
      }
      window.addEventListener("pagehide", () => {
        flushRuntimeTrace(), memorySampleTimer !== void 0 && (window.clearInterval(memorySampleTimer), reportRuntimeMemory("pagehide"));
      }), console.log("[DOOM 3 BFG Web] Engine initialization resolved.");
    } catch (err) {
      if (gameHasExited) return;
      console.error("[DOOM 3 BFG Web] Engine launch failed:", err), isEngineStarted = !1, loadingOverlay && loadingOverlay.classList.remove("hidden"), showLoadingError(`Engine crash during boot: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, engineLaunchFn();
}
document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", () => {
  main();
}) : main();
