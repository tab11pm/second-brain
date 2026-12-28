import { createMemoryRepository } from "./memory-repository";
import { runImportSyncContract, runRepositoryContract } from "./testing";

runRepositoryContract("memory repository", async () => createMemoryRepository());
runImportSyncContract("memory repository", async () => createMemoryRepository());
