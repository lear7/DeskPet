import type { PetConfig } from "./config";

const GREETINGS = (name: string) => [
  `${name}你好呀！`,
  `${name}，我是你的小机器人。`,
  `嘿嘿，${name}真可爱！`,
  `我们来玩吧，${name}！`,
  `${name}，抱抱！`,
  `我最喜欢${name}啦！`,
  `今天开心吗？`,
  `${name}来啦，太好了！`,
];

const PLAY = [
  `一二三四五，数数真有趣！`,
  `六七八九十，数完啦！`,
  `红色黄色蓝色，好好看！`,
  `我们来玩捉迷藏，我先闭眼睛！`,
  `一二三，木头人！`,
  `呱呱呱，小鸭子游泳！`,
  `小星星一闪一闪亮晶晶！`,
  `哇，你的声音好好听！`,
  `再说一遍，我学你说话！`,
  `按住按钮，我来学你叫！`,
];

export function pickReply(cfg: PetConfig): string {
  const name = cfg.childName || "宝贝";
  const pool = [...GREETINGS(name), ...PLAY];
  return pool[Math.floor(Math.random() * pool.length)]!;
}

export function sleepLine(cfg: PetConfig): string {
  const name = cfg.childName || "宝贝";
  return `${name}，我困了，去睡觉啦……`;
}
