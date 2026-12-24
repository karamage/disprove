export class Inventory {
  #stock = 0;
  #reservations = new Map<string, number>();

  restock(quantity: number): void {
    this.#stock += quantity;
  }

  reserve(order: string, quantity: number): boolean {
    if (quantity > this.#stock || this.#reservations.has(order)) return false;
    this.#stock -= quantity;
    this.#reservations.set(order, quantity);
    return true;
  }

  cancel(order: string): boolean {
    const quantity = this.#reservations.get(order);
    if (quantity === undefined) return false;
    this.#stock += quantity;
    return true;
  }

  get stock(): number {
    return this.#stock;
  }
}

/** The same, but a cancelled reservation is gone. */
export class InventoryFixed {
  #stock = 0;
  #reservations = new Map<string, number>();

  restock(quantity: number): void {
    this.#stock += quantity;
  }

  reserve(order: string, quantity: number): boolean {
    if (quantity > this.#stock || this.#reservations.has(order)) return false;
    this.#stock -= quantity;
    this.#reservations.set(order, quantity);
    return true;
  }

  cancel(order: string): boolean {
    const quantity = this.#reservations.get(order);
    if (quantity === undefined) return false;
    this.#reservations.delete(order);
    this.#stock += quantity;
    return true;
  }

  get stock(): number {
    return this.#stock;
  }
}
