/** 所有入口共用一把进行中锁，避免菜单与原按钮同时触发。 */
export function createSingleFlight() {
  let pending: Promise<unknown> | null = null;
  return function run<T>(operation: () => Promise<T>): Promise<T | undefined> {
    if (pending) return pending as Promise<T>;
    const task = operation();
    pending = task;
    return task.finally(() => {
      if (pending === task) pending = null;
    });
  };
}

export async function openWorkspaceAfterPrompt(actions: {
  prompt(): Promise<string>;
  openCurrent(): Promise<void>;
  openNew(): Promise<void>;
}) {
  const choice = await actions.prompt();
  if (choice === "current") await actions.openCurrent();
  if (choice === "new") await actions.openNew();
}

export async function saveDocuments(
  ids: readonly string[],
  save: (id: string) => Promise<void | "saved" | "cancelled">,
): Promise<string[]> {
  const errors: string[] = [];
  for (const id of new Set(ids)) {
    try {
      if ((await save(id)) === "cancelled") break;
    } catch (error) {
      errors.push(`${id}：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return errors;
}
