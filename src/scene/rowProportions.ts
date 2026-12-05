/**
 * Width a tooth shows in a frontal photograph, as a share of the central's. Behind the canine the upper
 * arch turns away from the camera: the same shares as the portrait proposal's (`FRONTAL_APPARENT_WIDTH`),
 * close to a recurring 70 % (Ward DH, Dent Clin North Am 2001;45:143–154). Wider shares set the premolars
 * a third of a tooth distal of the patient's own on a retracted photograph.
 */
export const EXPECTED_WIDTH_RATIO = {
  upper: [1, 0.72, 0.58, 0.38, 0.26, 0.20, 0.15] as const,
  lower: [1, 1.04, 1.02, 0.82, 0.69, 0.56, 0.50] as const,
};
