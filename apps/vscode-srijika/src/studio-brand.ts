import mark from '../media/srijika-structure.svg?raw';

// Bundle the Activity Bar mark so these views work offline with the existing nonce policy.
export const studioBrand = `<div class="studio-brand"><span aria-hidden="true">${mark}</span>Srijika Studio</div>`;
export const studioBrandStyles = `
  .studio-brand { display: flex; align-items: center; gap: 7px; color: var(--vscode-textLink-foreground); font-size: 11px; font-weight: 600; }
  .studio-brand svg { display: block; width: 20px; height: 20px; }
`;
