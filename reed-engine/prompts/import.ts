// The prompt a person copies into another assistant (ChatGPT, Claude, Gemini) to bring what it
// knows about them to Reed. What comes back is pasted into Reed like anything else and handled
// by the intake surface. No dependencies, so the app can import it.

export const MEMORY_IMPORT_PROMPT = `I'm moving to a new coach, Reed, and want him to know what you know about me. Please write out everything you remember or know about me from our conversations and your saved memory. Don't summarise it away: include specifics, numbers, dates and my own words where you have them.

Cover whatever you know of:
- my training and sports: what I do, how often, how long I've done it, current numbers and personal bests, programmes I've followed
- goals I've mentioned, and why they matter to me
- injuries, pain, health conditions, medication, sleep, diet and anything else health-related
- my body: height, weight and how they've changed
- my schedule, work, family and other things that shape when and how I can train
- what motivates me, what makes me quit, how I like to be spoken to and pushed
- preferences: equipment, places I train, things I love or hate doing
- anything else you think a coach should know

Write it as plain notes under short headings. For each thing, say roughly when you learned it if you know. If something is a guess rather than something I told you, mark it as a guess. If you don't know anything about a topic, skip it instead of making something up.`;
