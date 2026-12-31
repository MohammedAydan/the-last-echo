/**
 * What counts as an arm, in one place.
 *
 * Two tools need the same answer and used to hold their own copy: the character
 * build, which cuts `adam_arms.glb` out of the body, and the bounds pass, which
 * has to measure the space the character takes up rather than the width of a
 * T-pose. Two copies of a rule are two rules, and they drift.
 *
 * A triangle belongs to an arm when the bone that dominates it is one of these.
 */
export const ARM_BONES = /^(clavicle|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)/;

export const isArmBone = (name: string): boolean => ARM_BONES.test(name);
