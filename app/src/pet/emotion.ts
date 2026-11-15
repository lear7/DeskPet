/** 大模型回复开头的情绪标签，以及宠物可表达的情绪。 */
export type Emotion =
  | "neutral"
  | "happy"
  | "sad"
  | "surprised"
  | "love"
  | "thinking"
  | "sleepy"
  | "angry"
  | "proud";

export const EMOTIONS: readonly Emotion[] = [
  "neutral",
  "happy",
  "sad",
  "surprised",
  "love",
  "thinking",
  "sleepy",
  "angry",
  "proud",
];

export function isEmotion(v: string): v is Emotion {
  return (EMOTIONS as readonly string[]).includes(v);
}
