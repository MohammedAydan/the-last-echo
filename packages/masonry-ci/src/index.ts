// The kit's CI assertions.
//
// This package holds no copy of FOUNDATION_KINDS. The call site supplies it:
//
//   import { FOUNDATION_KINDS } from '@echo/masonry';
//   assertPiece(piece, FOUNDATION_KINDS);
//
// One import of the real enum, in the code that has it, is the point.
export * from './types.js';
export * from './assertions.js';
