/**
 * The event names the interaction layer speaks, written once.
 *
 * An interaction is announced on the application's event bus, and three
 * separate runtimes listen for it: the audio map plays the sound, the music
 * director counts the discovery, and the save runtime takes its safe point.
 * Until now the name was a string literal typed at each site, which is a defect
 * waiting for the day one of them changes: the firing side and the listening
 * side agree only because somebody typed the same characters twice, and a
 * mismatch is silent — no sound, no error, no red build.
 *
 * So the name lives here, both sides import it, and a test fails if the literal
 * reappears anywhere else.
 *
 * `RAN` is the name this build emits today. `SOUND` is the name the interaction
 * kit emits on its own branch; nothing in this build fires it and nothing here
 * subscribes to it. It is named here so that the day the kit merges, the two
 * names are in the same file and the divergence is a decision somebody makes
 * rather than a silence somebody discovers. When the kit lands, the consumer
 * moves to whichever constant the kit actually fires, in one place.
 */
export const INTERACTION_RAN_EVENT = "echo:interaction" as const;

/**
 * Fired by the interaction kit; not emitted by this build. See above.
 *
 * Exported with no consumer here on purpose, and it is not dead code: it is the
 * contract arriving before the branch that will use it. A name only written in
 * the branch that fires it is a name nobody on this side can see, which is how
 * the sound stops silently on the day that branch merges. If an unused-export
 * rule flags this symbol, the rule needs the exception, not the symbol.
 */
export const INTERACTION_SOUND_EVENT = "echo:interaction:sound" as const;

/**
 * Fired when an interaction was refused or when a climb did not move the
 * player. Both are announcements, not sounds: nothing listens to them today.
 */
export const INTERACTION_REJECTED_EVENT = "echo:interaction:rejected" as const;
export const INTERACTION_CLIMB_EVENT = "echo:interaction:climb" as const;
