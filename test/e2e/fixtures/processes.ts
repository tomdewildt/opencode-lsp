const PROCESS_EXIT_TIMEOUT_MS = 3000;

// Server processes can take a moment to exit after they were killed, so this waits for them first.
export async function waitForNoDescendantProcesses(): Promise<Array<string>> {
  const deadline = Date.now() + PROCESS_EXIT_TIMEOUT_MS;
  let descendants = findDescendantProcesses(process.pid);

  while (descendants.length > 0 && Date.now() < deadline) {
    await Bun.sleep(100);
    descendants = findDescendantProcesses(process.pid);
  }
  return descendants;
}

function findDescendantProcesses(rootPid: number): Array<string> {
  const listing = Bun.spawnSync(["ps", "-A", "-o", "pid=,ppid=,command="]);
  const processes = listing.stdout
    .toString()
    .trim()
    .split("\n")
    .map((line) => {
      const [pid, ppid, ...command] = line.trim().split(/\s+/);
      return { pid: Number(pid), ppid: Number(ppid), command: command.join(" ") };
    })
    // The listing itself is a child of this process.
    .filter(({ pid }) => pid !== listing.pid);

  const descendantPids = new Set([rootPid]);
  let hasFoundMore = true;
  while (hasFoundMore) {
    const found = processes.filter(({ pid, ppid }) => descendantPids.has(ppid) && !descendantPids.has(pid));
    found.forEach(({ pid }) => descendantPids.add(pid));
    hasFoundMore = found.length > 0;
  }

  return processes
    .filter(({ pid }) => pid !== rootPid && descendantPids.has(pid))
    .map(({ pid, command }) => `${pid} ${command}`);
}
