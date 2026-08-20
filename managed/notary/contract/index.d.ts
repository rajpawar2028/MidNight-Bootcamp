import type * as __compactRuntime from '@midnight-ntwrk/compact-runtime';

export type Notarization = { notarizedAt: bigint;
                             ownerCommitment: Uint8Array;
                             owner: Uint8Array;
                             label: string
                           };

export type Witnesses<PS> = {
  ownerSecret(context: __compactRuntime.WitnessContext<Ledger, PS>): [PS, Uint8Array];
}

export type ImpureCircuits<PS> = {
  notarize(context: __compactRuntime.CircuitContext<PS>,
           content_0: bigint[],
           label_0: string): __compactRuntime.CircuitResults<PS, []>;
  transfer(context: __compactRuntime.CircuitContext<PS>,
           fingerprint_0: Uint8Array,
           newOwnerSecret_0: Uint8Array,
           newLabel_0: string): __compactRuntime.CircuitResults<PS, []>;
  verifyKnowledge(context: __compactRuntime.CircuitContext<PS>,
                  fingerprint_0: Uint8Array,
                  content_0: bigint[]): __compactRuntime.CircuitResults<PS, []>;
}

export type ProvableCircuits<PS> = {
  notarize(context: __compactRuntime.CircuitContext<PS>,
           content_0: bigint[],
           label_0: string): __compactRuntime.CircuitResults<PS, []>;
  transfer(context: __compactRuntime.CircuitContext<PS>,
           fingerprint_0: Uint8Array,
           newOwnerSecret_0: Uint8Array,
           newLabel_0: string): __compactRuntime.CircuitResults<PS, []>;
  verifyKnowledge(context: __compactRuntime.CircuitContext<PS>,
                  fingerprint_0: Uint8Array,
                  content_0: bigint[]): __compactRuntime.CircuitResults<PS, []>;
}

export type PureCircuits = {
}

export type Circuits<PS> = {
  notarize(context: __compactRuntime.CircuitContext<PS>,
           content_0: bigint[],
           label_0: string): __compactRuntime.CircuitResults<PS, []>;
  transfer(context: __compactRuntime.CircuitContext<PS>,
           fingerprint_0: Uint8Array,
           newOwnerSecret_0: Uint8Array,
           newLabel_0: string): __compactRuntime.CircuitResults<PS, []>;
  verifyKnowledge(context: __compactRuntime.CircuitContext<PS>,
                  fingerprint_0: Uint8Array,
                  content_0: bigint[]): __compactRuntime.CircuitResults<PS, []>;
}

export type Ledger = {
  notarizations: {
    isEmpty(): boolean;
    size(): bigint;
    member(key_0: Uint8Array): boolean;
    lookup(key_0: Uint8Array): Notarization;
    [Symbol.iterator](): Iterator<[Uint8Array, Notarization]>
  };
  verifications: {
    isEmpty(): boolean;
    size(): bigint;
    member(key_0: Uint8Array): boolean;
    lookup(key_0: Uint8Array): bigint;
    [Symbol.iterator](): Iterator<[Uint8Array, bigint]>
  };
  readonly lastNotarized: Uint8Array;
  readonly lastVerified: Uint8Array;
  readonly sequence: bigint;
}

export type ContractReferenceLocations = any;

export declare const contractReferenceLocations : ContractReferenceLocations;

export declare class Contract<PS = any, W extends Witnesses<PS> = Witnesses<PS>> {
  witnesses: W;
  circuits: Circuits<PS>;
  impureCircuits: ImpureCircuits<PS>;
  provableCircuits: ProvableCircuits<PS>;
  constructor(witnesses: W);
  initialState(context: __compactRuntime.ConstructorContext<PS>): __compactRuntime.ConstructorResult<PS>;
}

export declare function ledger(state: __compactRuntime.StateValue | __compactRuntime.ChargedState): Ledger;
export declare const pureCircuits: PureCircuits;
