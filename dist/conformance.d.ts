import { type Policy } from './core.ts';
export interface ConformanceCase {
    /** The case's own name, ready to hand to `it(...)`. */
    readonly name: string;
    readonly fn: () => void | Promise<void>;
}
/**
 * The cases that pin the policy for one app. Pass the same policy the worker is given; the data paths are
 * yours, and the kit holds them to the rule.
 */
export declare function shellConformance(policy: Policy): ConformanceCase[];
