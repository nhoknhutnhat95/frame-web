/**
 * How long each review is given before it passes on its own: three days for
 * the internal review, and three more for the client's once it reaches them.
 *
 * One pace, and nothing to choose. There were two — standard and urgent, 24 and
 * 5 hours, picked at upload and applied to both stages — and the choice went
 * with them (D142).
 *
 * Passing the internal review approves the version internally and hands it to
 * the client, the same as a reviewer clicking approve; passing the client's
 * approves it. So an unattended version reaches approved about six days after
 * its internal review began, with nobody having opened it. That is what the
 * rule means, and the cost of it.
 *
 * Here rather than in the transition policy because the upload dialog says it
 * too, and a screen has no business importing from the server's modules.
 */
export const REVIEW_TIMEOUT_HOURS = 72;
