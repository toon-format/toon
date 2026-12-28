export const cardData = {
  title: 'Token-Oriented Object Notation',
  tagline: 'Compact, human-readable serialization of JSON data for LLM prompts',
  command: 'npx @toon-format/cli',
  example: {
    orders: [
      { id: 1, customer: { name: 'Ada', city: 'Berlin' }, total: 9.5 },
      { id: 2, customer: { name: 'Bob', city: 'Paris' }, total: 14.2 },
    ],
  },
  notes: ['fields declared once', 'rows stay flat', '[N] guards truncation'],
  // From the efficiency ranking in `benchmarks/results/retrieval-accuracy.md`.
  formats: [
    {
      name: 'TOON',
      tokens: 2474,
      accuracyPer1kTokens: 29.2,
      bestFor: ['repeated structure', 'tables'],
    },
    {
      name: 'JSON',
      tokens: 4308,
      accuracyPer1kTokens: 16.6,
      bestFor: ['varying fields', 'deep trees'],
    },
  ],
} as const

export const comparisonData = {
  // Formatted like the JSON block in https://johann.schopplich.com/en/projects/toon, so both state the
  // same token count.
  json: `{
  "location": {
    "city": "Berlin",
    "country": "DE",
    "units": "metric"
  },
  "alerts": ["frost", "wind"],
  "forecast": [
    { "day": "Mon", "temp": { "min": -2, "max": 4 }, "condition": "snow", "rainChance": 80 },
    { "day": "Tue", "temp": { "min": 1, "max": 7 }, "condition": "cloudy", "rainChance": 20 },
    { "day": "Wed", "temp": { "min": 3, "max": 11 }, "condition": "sunny", "rainChance": 5 }
  ]
}`,
} as const
