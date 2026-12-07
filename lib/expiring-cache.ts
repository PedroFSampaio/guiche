// Bound retained payload weight as well as entry count. Values expire even if never read again.
export class ExpiringCache<T> {
    private entries = new Map<string, { value: T; until: number; weight: number }>();
    private weight = 0;
    private maxEntries: number;
    private maxWeight: number;
    constructor(maxEntries: number, maxWeight: number) { this.maxEntries = maxEntries; this.maxWeight = maxWeight; }
    get(key: string, now = Date.now()): T | undefined {
        const entry = this.entries.get(key);
        if (!entry) return;
        if (entry.until <= now) { this.remove(key); return; }
        this.entries.delete(key); this.entries.set(key, entry);
        return entry.value;
    }
    set(key: string, value: T, until: number, weight = 1, now = Date.now()) {
        this.purge(now); this.remove(key);
        if (until <= now || weight > this.maxWeight || weight < 0) return;
        while (this.entries.size >= this.maxEntries || this.weight + weight > this.maxWeight) {
            const oldest = this.entries.keys().next().value;
            if (oldest === undefined) return;
            this.remove(oldest);
        }
        this.entries.set(key, { value, until, weight }); this.weight += weight;
    }
    private remove(key: string) {
        const entry = this.entries.get(key);
        if (entry) { this.weight -= entry.weight; this.entries.delete(key); }
    }
    purge(now = Date.now()) { for (const [key, entry] of this.entries) if (entry.until <= now) this.remove(key); }
    clear() { this.entries.clear(); this.weight = 0; }
    stats(now = Date.now()) { this.purge(now); return { entries: this.entries.size, weight: this.weight }; }
}
