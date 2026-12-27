/** How many rounds the live experiment runs (server/probe.ts). */
export const ROUNDS = 25;
/**
 * Goes up when the code under test changes, so rounds of different versions never share a number.
 * 1: Dec 27, three rounds. The third one caught a report that broke off and could not be written again.
 * 2: with that fixed, and with files read together.
 */
export const VERSION = 2;
