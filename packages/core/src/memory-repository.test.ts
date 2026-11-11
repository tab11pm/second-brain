import { createMemoryRepository } from "./memory-repository";
import { runRepositoryContract } from "./testing";

runRepositoryContract("memory repository", async () => createMemoryRepository());
