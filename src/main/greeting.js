'use strict';

const SLOTS = [
  {
    id: 'early',
    start: 5,
    end: 9,
    lines: [
      '早上好呀，今天也慢慢来，不用着急～',
      '早安！刚睡醒也要记得吃点早餐哦。',
      '新的一天开始啦，小汐陪你一起加油！',
      '早呀，先伸个懒腰，再出发吧。',
    ],
  },
  {
    id: 'morning',
    start: 9,
    end: 12,
    lines: [
      '上午好！灵感会自己找上门的。',
      '认真做事的你，闪闪发光呢。',
      '喝口水，再继续吧，小汐在呢。',
      '上午也要元气满满呀！',
    ],
  },
  {
    id: 'noon',
    start: 12,
    end: 14,
    lines: [
      '中午啦，记得好好吃饭呀。',
      '午休时间到，闭眼放松一下吧。',
      '吃饭了吗？别忘了补充能量哦。',
      '吃完午饭，眯一会儿也不错～',
    ],
  },
  {
    id: 'afternoon',
    start: 14,
    end: 18,
    lines: [
      '下午好，来杯下午茶提提神吧。',
      '下午容易犯困，小汐也有点想打瞌睡呢……',
      '慢慢来，把今天的小目标一点点完成吧。',
      '休息一下吧，看看窗外也很不错。',
    ],
  },
  {
    id: 'evening',
    start: 18,
    end: 22,
    lines: [
      '晚上好，今天辛苦啦。',
      '下班时间到，把烦恼先放一边吧。',
      '晚上好呀，今天有什么开心的事吗？',
      '夜色正好，记得放松一下自己。',
    ],
  },
  {
    id: 'night',
    start: 22,
    end: 5,
    lines: [
      '夜深了，小汐也困得睁不开眼啦……',
      '太晚啦，早点休息对身体好哦。',
      '还在忙吗？记得给自己留一点睡眠时间。',
      '晚安，愿明天醒来时心情很好。',
    ],
  },
];

const FESTIVALS = {
  '01-01': { name: '元旦', lines: ['元旦快乐！新的一年，请多多指教～', '新年第一天，小汐来报到啦！'] },
  '02-14': { name: '情人节', lines: ['情人节快乐，愿今天有点甜。', '今天也要被温柔对待呀。'] },
  '03-08': { name: '妇女节', lines: ['节日快乐！你一直都很有力量。', '今天是属于你的节日，开心一点吧！'] },
  '05-01': { name: '劳动节', lines: ['劳动节快乐！辛苦了，记得休息哦。', '今天适合给自己放个小假。'] },
  '06-01': { name: '儿童节', lines: ['儿童节快乐！保持一颗好奇的心吧。', '今天可以理直气壮地吃糖哦～'] },
  '09-10': { name: '教师节', lines: ['教师节快乐，谢谢每一位引路人。', '今天向老师们说声谢谢吧。'] },
  '10-01': { name: '国庆节', lines: ['国庆节快乐！假期也要照顾好自己。', '国庆到啦，愿你有个好心情。'] },
  '12-25': { name: '圣诞节', lines: ['圣诞快乐！小汐把好心情送给你。', '圣诞快乐～今天有没有准备小惊喜？'] },
};

function timeSlotForHour(hour) {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  return SLOTS.find((slot) => {
    if (slot.start < slot.end) return h >= slot.start && h < slot.end;
    return h >= slot.start || h < slot.end;
  });
}

function pickFrom(list, rng = Math.random) {
  return list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
}

function getGreeting(now = Date.now(), rng = Math.random) {
  const date = new Date(now);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const festival = FESTIVALS[`${mm}-${dd}`];
  const slot = timeSlotForHour(date.getHours());
  if (festival) {
    return { text: pickFrom(festival.lines, rng), category: 'greeting', categoryLabel: '节日问候', source: null, action: null };
  }
  return { text: pickFrom(slot.lines, rng), category: 'greeting', categoryLabel: '时间问候', source: null, action: null };
}

module.exports = { SLOTS, FESTIVALS, timeSlotForHour, getGreeting };
