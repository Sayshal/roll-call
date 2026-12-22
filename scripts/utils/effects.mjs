/**
 * Whether this device asks for reduced motion.
 * @returns {boolean} Whether it does.
 */
export function reducedMotion() {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * A random entry of a list.
 * @param {Array} list The list.
 * @returns {*} One entry, or undefined when the list is empty.
 */
export function randomEntry(list) {
  return list[Math.floor(Math.random() * list.length)];
}

/**
 * A random number in a range.
 * @param {number} min Lowest value.
 * @param {number} max Highest value.
 * @returns {number} The number.
 */
export function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}
