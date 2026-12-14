/* Diction - starterData.js
 * Hardcoded starter content. Never written to storage; ids start with "starter-".
 */

function deepFreeze(o) {
  Object.getOwnPropertyNames(o).forEach(function (k) {
    const v = o[k];
    if (v && typeof v === 'object') deepFreeze(v);
  });
  return Object.freeze(o);
}

/* Shadowing: beginner daily topics, 6 short sentences each */
export const shadowingTopics = deepFreeze([
  {
    id: 'starter-shadow-morning', title: 'Morning Routine', sentences: [
      'I usually wake up around seven in the morning.',
      'First, I drink a glass of warm water.',
      'Then I spend ten minutes planning my schedule.',
      'After that, I take a quick shower and get ready.',
      'I have a simple breakfast before I leave home.',
      'Starting the day slowly helps me stay calm and focused.'
    ]
  },
  {
    id: 'starter-shadow-standup', title: 'Daily Standup', sentences: [
      'Good morning, everyone. Let me share a quick update.',
      'Yesterday, I finished the main part of my task.',
      'Today, I will test it and fix any small issues.',
      'I am waiting for feedback from the design team.',
      'If I get stuck, I will ask for help early.',
      'That is all from my side. Thank you.'
    ]
  },
  {
    id: 'starter-shadow-intro', title: 'Casual Intro', sentences: [
      'Hi, my name is Sam. Nice to meet you.',
      'I live in a small town, but I work in the city.',
      'I work as a designer, and I enjoy clean, simple ideas.',
      'In my free time, I like to listen to music and walk.',
      'I am learning to speak English more clearly.',
      'What about you? What do you like to do?'
    ]
  },
  {
    id: 'starter-shadow-cafe', title: 'At the Cafe', sentences: [
      'Hi, can I have a medium cappuccino, please?',
      'Do you have any fresh sandwiches today?',
      'I will take the vegetable one, without cheese.',
      'Can I pay by card, or do you only take cash?',
      'Could I get the bill, please?',
      'Thank you. Have a great day!'
    ]
  },
  {
    id: 'starter-shadow-help', title: 'Asking for Help', sentences: [
      'Excuse me, could you help me for a minute?',
      'I am trying to find the nearest bus stop.',
      'Is it far from here, or can I walk?',
      'Could you please say that again, more slowly?',
      'I understand now. Thank you so much for your help.',
      'I really appreciate it.'
    ]
  }
]);

/* Teleprompter: sample paragraphs */
export const teleprompterPassages = deepFreeze([
  {
    id: 'starter-read-morning', title: 'Morning Routine - Part 1',
    text: 'I usually wake up early because a quiet environment helps me start the day well. Before checking my phone, I review my daily schedule and decide what needs attention immediately. Then I make a cup of tea and prepare a simple breakfast. I do not rush, because a calm start usually gives me better focus for the rest of the day.'
  },
  {
    id: 'starter-read-learning', title: 'Learning Every Day',
    text: 'Learning a language is like building a habit. You do not need to study for hours; ten focused minutes every day can make a real difference. Speak clearly, listen carefully, and do not be afraid of small mistakes. Every mistake shows you what to practice next, and every practice session makes your voice stronger.'
  },
  {
    id: 'starter-read-walk', title: 'A Quiet Walk',
    text: 'On weekends, I enjoy a long walk near the river. The air is fresh, the streets are quiet, and I can think clearly. Sometimes I carry a notebook to write down simple ideas. By the time I return home, I feel relaxed and ready to start the week with a clear mind.'
  },
  {
    id: 'starter-read-focus', title: 'Work and Focus',
    text: 'To finish important work, I turn off notifications and set a timer for forty minutes. During that time, I focus on only one task. When the timer rings, I take a short break, stretch my arms, and drink some water. This simple method helps me work better and feel less tired.'
  },
  {
    id: 'starter-read-talking', title: 'Talking to People',
    text: 'Good communication begins with listening. When someone speaks, pay attention to their words and ask thoughtful questions. Then answer in short, clear sentences. If you do not know a word, describe it with simpler words instead of staying silent. Confidence grows when you keep the conversation moving.'
  }
]);

/* 60s Free Speak: prompts with Rescue Hints (2-3 starters + 4-5 helper words) */
export const speakPrompts = deepFreeze([
  {
    id: 'starter-speak-morning', prompt: 'Describe your morning routine from waking up to starting work.',
    starters: ['First, I usually...', 'After that, I spend a few minutes...', 'Before I start work, I...'],
    words: ['schedule', 'breakfast', 'refreshing', 'focus', 'habit']
  },
  {
    id: 'starter-speak-place', prompt: 'Talk about a place you like to visit and why you enjoy it.',
    starters: ['One place I really like is...', 'I enjoy it because...', 'Whenever I go there, I...'],
    words: ['peaceful', 'crowded', 'view', 'memories', 'relax']
  },
  {
    id: 'starter-speak-friend', prompt: 'Describe a close friend and how you first met.',
    starters: ['I first met my friend when...', 'What I like most about them is...', 'We often...'],
    words: ['trust', 'funny', 'supportive', 'childhood', 'honest']
  },
  {
    id: 'starter-speak-cook', prompt: 'Explain how you cook your favorite dish.',
    starters: ['To make this dish, you first need...', 'Next, you should...', 'Finally, you serve it with...'],
    words: ['ingredients', 'chop', 'simmer', 'flavor', 'recipe']
  },
  {
    id: 'starter-speak-problem', prompt: 'Talk about a problem you solved recently.',
    starters: ['Recently, I had a problem with...', 'To fix it, I decided to...', 'In the end, I learned that...'],
    words: ['solution', 'challenge', 'patience', 'advice', 'result']
  },
  {
    id: 'starter-speak-day', prompt: 'Describe a day you would love to live again.',
    starters: ['The day I remember best is...', 'In the morning, we...', 'It was special because...'],
    words: ['unforgettable', 'together', 'celebrate', 'weather', 'smile']
  },
  {
    id: 'starter-speak-relax', prompt: 'What do you do to relax after a long day?',
    starters: ['After a long day, I usually...', 'It helps me because...', 'On busy days, I also...'],
    words: ['unwind', 'music', 'stretch', 'stress', 'calm']
  },
  {
    id: 'starter-speak-skill', prompt: 'Talk about a skill you want to learn and how you will practice it.',
    starters: ['I would like to learn...', 'I will start by...', 'It will help me to...'],
    words: ['improve', 'practice', 'beginner', 'goal', 'progress']
  },
  {
    id: 'starter-speak-phone', prompt: 'Describe how you use your phone during a normal day.',
    starters: ['In the morning, I check...', 'I mostly use my phone for...', 'I try not to...'],
    words: ['notifications', 'messages', 'useful', 'distracting', 'screen']
  },
  {
    id: 'starter-speak-festival', prompt: 'Describe a festival you enjoy and what people do during it.',
    starters: ['One festival I enjoy is...', 'People usually...', 'My favorite part is...'],
    words: ['tradition', 'family', 'decorate', 'sweets', 'lights']
  },
  {
    id: 'starter-speak-show', prompt: 'Talk about a movie or show you watched recently.',
    starters: ['Recently, I watched...', 'The story is about...', 'I would recommend it because...'],
    words: ['plot', 'character', 'ending', 'exciting', 'recommend']
  },
  {
    id: 'starter-speak-why', prompt: 'Explain why speaking English clearly matters to you.',
    starters: ['For me, speaking English matters because...', 'It helps me to...', 'In the future, I want to...'],
    words: ['confidence', 'career', 'communicate', 'opportunity', 'fluent']
  }
]);

export function pickPrompt(index) {
  const i = ((index % speakPrompts.length) + speakPrompts.length) % speakPrompts.length;
  return speakPrompts[i];
}

/* Slice game: word packs (all lowercase, 4+ letters) */
export const wordPacks = deepFreeze([
  {
    id: 'starter-words-everyday', title: 'Everyday words', words: [
      'morning', 'breakfast', 'kitchen', 'window', 'garden', 'mobile', 'charger', 'battery', 'traffic', 'station',
      'ticket', 'journey', 'holiday', 'weekend', 'evening', 'medicine', 'doctor', 'hospital', 'pharmacy', 'delivery',
      'payment', 'balance', 'account', 'meeting', 'project', 'deadline', 'manager', 'client', 'report', 'email',
      'message', 'internet', 'network', 'password', 'camera', 'picture', 'music', 'movie', 'dinner', 'mirror'
    ]
  },
  {
    id: 'starter-words-tricky', title: 'Tricky words', words: [
      'comfortable', 'vegetable', 'february', 'wednesday', 'schedule', 'specific', 'particular', 'necessary', 'library', 'literature',
      'temperature', 'interesting', 'chocolate', 'business', 'government', 'environment', 'equipment', 'available', 'probably', 'recipe',
      'receipt', 'clothes', 'three', 'thought', 'through', 'although', 'enough', 'laughter', 'daughter', 'honest',
      'answer', 'island', 'castle', 'listen', 'whistle', 'mortgage', 'sandwich', 'stomach', 'restaurant', 'jewellery'
    ]
  },
  {
    id: 'starter-words-long', title: 'Long words', words: [
      'responsibility', 'communication', 'opportunity', 'unfortunately', 'accommodation', 'administration', 'appreciation', 'congratulations',
      'determination', 'entertainment', 'environmental', 'extraordinary', 'imagination', 'independent', 'information', 'international',
      'organization', 'performance', 'professional', 'qualification', 'relationship', 'representative', 'significant', 'transportation',
      'understanding', 'university', 'unbelievable', 'characteristic', 'pronunciation', 'vocabulary'
    ]
  }
]);
