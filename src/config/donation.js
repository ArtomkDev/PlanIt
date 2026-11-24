// Donation options; an option with an empty url is not shown.
export const DONATION_OPTIONS = [
  { id: 'monobank', name: 'Monobank', url: 'https://send.monobank.ua/jar/Wwjj5jPuX' },
  { id: 'kofi', name: 'Ko-fi', url: '' },
  { id: 'buymeacoffee', name: 'Buy Me a Coffee', url: '' },
].filter((option) => option.url);
