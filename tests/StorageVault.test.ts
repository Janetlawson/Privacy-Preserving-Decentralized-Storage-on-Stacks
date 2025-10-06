// StorageVault.test.ts

import { describe, it, expect, beforeEach } from "vitest";
import { stringAsciiCV, uintCV } from "@stacks/transactions";

const ERR_UNAUTHORIZED = 3000;
const ERR_INSUFFICIENT_FUNDS = 3001;
const ERR_FILE_ALREADY_EXISTS = 3002;
const ERR_FILE_NOT_FOUND = 3003;
const ERR_INVALID_HASH = 3005;
const ERR_INVALID_METADATA = 3006;
const ERR_INVALID_STORAGE_FEE = 3007;
const ERR_VAULT_NOT_ACTIVE = 3008;
const ERR_INVALID_OWNER = 3009;
const ERR_MAX_FILES_EXCEEDED = 3010;
const ERR_NOT_OWNER = 3013;

type Ok<T> = { ok: true; value: T };
type Err = { ok: false; value: number };
type Result<T> = Ok<T> | Err;

interface File {
  hash: Uint8Array;
  metadata: string;
  storedAt: number;
  owner: string;
}

interface VaultUpdate {
  updatedAt: number;
  updater: string;
  newFee: number;
}

class StorageVaultMock {
  state: {
    owner: string;
    vaultStatus: boolean;
    maxFiles: number;
    storageFee: number;
    nextFileId: number;
    files: Map<number, File>;
    fileIdsByOwner: Map<string, number[]>;
    vaultUpdates: Map<number, VaultUpdate>;
  } = {
    owner: "",
    vaultStatus: true,
    maxFiles: 1000,
    storageFee: 100,
    nextFileId: 0,
    files: new Map(),
    fileIdsByOwner: new Map(),
    vaultUpdates: new Map(),
  };
  blockHeight: number = 0;
  caller: string = "ST1TEST";
  paymentGateway: { payStorageFee: (fee: number) => Result<boolean> } = {
    payStorageFee: (_fee: number) => ({ ok: true, value: true }),
  };
  events: Array<{ event: string; id?: number }> = [];

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      owner: this.caller,
      vaultStatus: true,
      maxFiles: 1000,
      storageFee: 100,
      nextFileId: 0,
      files: new Map(),
      fileIdsByOwner: new Map(),
      vaultUpdates: new Map(),
    };
    this.blockHeight = 0;
    this.caller = "ST1TEST";
    this.events = [];
  }

  getVaultOwner(): Result<string> {
    return { ok: true, value: this.state.owner };
  }

  getVaultStatus(): Result<boolean> {
    return { ok: true, value: this.state.vaultStatus };
  }

  getMaxFiles(): Result<number> {
    return { ok: true, value: this.state.maxFiles };
  }

  getStorageFee(): Result<number> {
    return { ok: true, value: this.state.storageFee };
  }

  getFile(fileId: number): Result<File | undefined> {
    return { ok: true, value: this.state.files.get(fileId) };
  }

  getFilesByOwner(user: string): Result<number[] | undefined> {
    return { ok: true, value: this.state.fileIdsByOwner.get(user) };
  }

  getVaultUpdate(updateId: number): Result<VaultUpdate | undefined> {
    return { ok: true, value: this.state.vaultUpdates.get(updateId) };
  }

  setStorageFee(newFee: number): Result<boolean> {
    if (this.caller !== this.state.owner) return { ok: false, value: ERR_UNAUTHORIZED };
    if (newFee <= 0) return { ok: false, value: ERR_INVALID_STORAGE_FEE };
    this.state.storageFee = newFee;
    return { ok: true, value: true };
  }

  setMaxFiles(newMax: number): Result<boolean> {
    if (this.caller !== this.state.owner) return { ok: false, value: ERR_UNAUTHORIZED };
    if (newMax <= 0) return { ok: false, value: ERR_INVALID_STORAGE_FEE };
    this.state.maxFiles = newMax;
    return { ok: true, value: true };
  }

  toggleVaultStatus(): Result<boolean> {
    if (this.caller !== this.state.owner) return { ok: false, value: ERR_UNAUTHORIZED };
    this.state.vaultStatus = !this.state.vaultStatus;
    return { ok: true, value: this.state.vaultStatus };
  }

  storeFile(hash: Uint8Array, metadata: string): Result<number> {
    if (!this.state.vaultStatus) return { ok: false, value: ERR_VAULT_NOT_ACTIVE };
    if (this.caller !== this.state.owner) return { ok: false, value: ERR_NOT_OWNER };
    if (hash.length !== 32) return { ok: false, value: ERR_INVALID_HASH };
    if (metadata.length > 256) return { ok: false, value: ERR_INVALID_METADATA };
    const currentFiles = this.state.fileIdsByOwner.get(this.caller) || [];
    if (currentFiles.length >= this.state.maxFiles) return { ok: false, value: ERR_MAX_FILES_EXCEEDED };
    const fileId = this.state.nextFileId;
    if (this.state.files.has(fileId)) return { ok: false, value: ERR_FILE_ALREADY_EXISTS };
    const payResult = this.paymentGateway.payStorageFee(this.state.storageFee);
    if (!payResult.ok) return { ok: false, value: ERR_INSUFFICIENT_FUNDS };
    this.state.files.set(fileId, { hash, metadata, storedAt: this.blockHeight, owner: this.caller });
    this.state.fileIdsByOwner.set(this.caller, [...currentFiles, fileId]);
    this.state.nextFileId++;
    this.events.push({ event: "file-stored", id: fileId });
    return { ok: true, value: fileId };
  }

  updateFile(fileId: number, newHash: Uint8Array, newMetadata: string): Result<boolean> {
    const file = this.state.files.get(fileId);
    if (!file) return { ok: false, value: ERR_FILE_NOT_FOUND };
    if (file.owner !== this.caller) return { ok: false, value: ERR_NOT_OWNER };
    if (newHash.length !== 32) return { ok: false, value: ERR_INVALID_HASH };
    if (newMetadata.length > 256) return { ok: false, value: ERR_INVALID_METADATA };
    this.state.files.set(fileId, { hash: newHash, metadata: newMetadata, storedAt: this.blockHeight, owner: this.caller });
    this.events.push({ event: "file-updated", id: fileId });
    return { ok: true, value: true };
  }

  deleteFile(fileId: number): Result<boolean> {
    const file = this.state.files.get(fileId);
    if (!file) return { ok: false, value: ERR_FILE_NOT_FOUND };
    if (file.owner !== this.caller) return { ok: false, value: ERR_NOT_OWNER };
    this.state.files.delete(fileId);
    const currentFiles = this.state.fileIdsByOwner.get(this.caller) || [];
    this.state.fileIdsByOwner.set(this.caller, currentFiles.filter(id => id !== fileId));
    this.events.push({ event: "file-deleted", id: fileId });
    return { ok: true, value: true };
  }

  transferOwnership(newOwner: string): Result<boolean> {
    if (this.caller !== this.state.owner) return { ok: false, value: ERR_UNAUTHORIZED };
    if (newOwner === this.caller) return { ok: false, value: ERR_INVALID_OWNER };
    this.state.owner = newOwner;
    return { ok: true, value: true };
  }
}

describe("StorageVault", () => {
  let contract: StorageVaultMock;

  beforeEach(() => {
    contract = new StorageVaultMock();
    contract.reset();
  });

  it("stores a file successfully", () => {
    const hash = new Uint8Array(32).fill(1);
    const result = contract.storeFile(hash, "metadata");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(0);
    const file = contract.getFile(0).value;
    expect(file?.hash).toEqual(hash);
    expect(file?.metadata).toBe("metadata");
    expect(file?.storedAt).toBe(0);
    expect(file?.owner).toBe("ST1TEST");
    expect(contract.events).toEqual([{ event: "file-stored", id: 0 }]);
  });

  it("rejects file storage when vault inactive", () => {
    contract.toggleVaultStatus();
    const hash = new Uint8Array(32).fill(1);
    const result = contract.storeFile(hash, "metadata");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_VAULT_NOT_ACTIVE);
  });

  it("rejects invalid hash", () => {
    const hash = new Uint8Array(31).fill(1);
    const result = contract.storeFile(hash, "metadata");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_HASH);
  });

  it("rejects invalid metadata", () => {
    const hash = new Uint8Array(32).fill(1);
    const longMetadata = "a".repeat(257);
    const result = contract.storeFile(hash, longMetadata);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_METADATA);
  });

  it("rejects when max files exceeded", () => {
    contract.state.maxFiles = 1;
    const hash = new Uint8Array(32).fill(1);
    contract.storeFile(hash, "metadata1");
    const result = contract.storeFile(hash, "metadata2");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_MAX_FILES_EXCEEDED);
  });

  it("updates a file successfully", () => {
    const hash = new Uint8Array(32).fill(1);
    contract.storeFile(hash, "old");
    const newHash = new Uint8Array(32).fill(2);
    const result = contract.updateFile(0, newHash, "new");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const file = contract.getFile(0).value;
    expect(file?.hash).toEqual(newHash);
    expect(file?.metadata).toBe("new");
    expect(contract.events[1]).toEqual({ event: "file-updated", id: 0 });
  });

  it("rejects update for non-existent file", () => {
    const hash = new Uint8Array(32).fill(1);
    const result = contract.updateFile(99, hash, "new");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_FILE_NOT_FOUND);
  });

  it("rejects update by non-owner", () => {
    const hash = new Uint8Array(32).fill(1);
    contract.storeFile(hash, "metadata");
    contract.caller = "ST2FAKE";
    const newHash = new Uint8Array(32).fill(2);
    const result = contract.updateFile(0, newHash, "new");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_OWNER);
  });

  it("deletes a file successfully", () => {
    const hash = new Uint8Array(32).fill(1);
    contract.storeFile(hash, "metadata");
    const result = contract.deleteFile(0);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.getFile(0).value).toBeUndefined();
    expect(contract.getFilesByOwner("ST1TEST").value).toEqual([]);
    expect(contract.events[1]).toEqual({ event: "file-deleted", id: 0 });
  });

  it("rejects delete for non-existent file", () => {
    const result = contract.deleteFile(99);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_FILE_NOT_FOUND);
  });

  it("rejects delete by non-owner", () => {
    const hash = new Uint8Array(32).fill(1);
    contract.storeFile(hash, "metadata");
    contract.caller = "ST2FAKE";
    const result = contract.deleteFile(0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_OWNER);
  });

  it("transfers ownership successfully", () => {
    const result = contract.transferOwnership("ST2NEW");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.state.owner).toBe("ST2NEW");
  });

  it("rejects ownership transfer by non-owner", () => {
    contract.caller = "ST2FAKE";
    const result = contract.transferOwnership("ST3NEW");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_UNAUTHORIZED);
  });

  it("rejects ownership transfer to self", () => {
    const result = contract.transferOwnership("ST1TEST");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_OWNER);
  });

  it("sets storage fee successfully", () => {
    const result = contract.setStorageFee(200);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.state.storageFee).toBe(200);
  });

  it("rejects storage fee change by non-owner", () => {
    contract.caller = "ST2FAKE";
    const result = contract.setStorageFee(200);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_UNAUTHORIZED);
  });

  it("rejects invalid storage fee", () => {
    const result = contract.setStorageFee(0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_STORAGE_FEE);
  });

  it("toggles vault status successfully", () => {
    const result = contract.toggleVaultStatus();
    expect(result.ok).toBe(true);
    expect(result.value).toBe(false);
    expect(contract.state.vaultStatus).toBe(false);
  });

  it("rejects toggle by non-owner", () => {
    contract.caller = "ST2FAKE";
    const result = contract.toggleVaultStatus();
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_UNAUTHORIZED);
  });

  it("gets files by owner correctly", () => {
    const hash = new Uint8Array(32).fill(1);
    contract.storeFile(hash, "metadata1");
    contract.storeFile(hash, "metadata2");
    const result = contract.getFilesByOwner("ST1TEST");
    expect(result.ok).toBe(true);
    expect(result.value).toEqual([0, 1]);
  });

  it("parses file metadata with Clarity", () => {
    const cv = stringAsciiCV("metadata");
    expect(cv.value).toBe("metadata");
  });

  it("parses file id with Clarity", () => {
    const cv = uintCV(10);
    expect(cv.value).toEqual(BigInt(10));
  });
});