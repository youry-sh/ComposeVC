/**
 * Граф зависимостей модулей.
 *
 * Зависимости разрешаются до активации: цикл или отсутствующий обязательный
 * модуль возвращают понятную ошибку, а не зависший Promise.
 */

export type DependencyReader = (id: string) => string[];

/**
 * Возвращает цикл, если он есть: `["a", "b", "a"]`.
 * `null` — граф от `start` ациклический.
 */
export function findCycle(start: string, dependenciesOf: DependencyReader): string[] | null {
  const done = new Set<string>();
  const stack: string[] = [];
  const onStack = new Set<string>();

  const walk = (id: string): string[] | null => {
    if (onStack.has(id)) {
      const from = stack.indexOf(id);
      return [...stack.slice(from), id];
    }
    if (done.has(id)) return null;
    stack.push(id);
    onStack.add(id);
    for (const dep of dependenciesOf(id)) {
      const cycle = walk(dep);
      if (cycle) return cycle;
    }
    stack.pop();
    onStack.delete(id);
    done.add(id);
    return null;
  };

  return walk(start);
}

/**
 * Порядок активации: зависимости раньше зависимых.
 * Неизвестные id и циклы не бросают исключение — они просто не попадают
 * в порядок (диагностику даёт `findCycle`).
 */
export function activationOrder(ids: string[], dependenciesOf: DependencyReader): string[] {
  const present = new Set(ids);
  const seen = new Set<string>();
  const order: string[] = [];

  const walk = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    for (const dep of dependenciesOf(id)) {
      if (present.has(dep)) walk(dep);
    }
    order.push(id);
  };

  for (const id of ids) walk(id);
  return order;
}
