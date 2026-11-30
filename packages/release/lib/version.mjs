export const BUMP_TYPES = ['patch', 'minor', 'major']

export function bumpVersion(current, type) {
  const [major, minor, patch] = current.split('.').map(Number)
  if (type === 'patch') return `${major}.${minor}.${patch + 1}`
  if (type === 'minor') return `${major}.${minor + 1}.0`
  return `${major + 1}.0.0`
}
