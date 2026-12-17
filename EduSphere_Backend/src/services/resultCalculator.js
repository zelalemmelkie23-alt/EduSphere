const DECIMAL_SCALE = 30;
const SCALE_FACTOR = 10n ** BigInt(DECIMAL_SCALE);

function minorUnits(value, label) {
  const text = String(value);
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(text)) {
    throw new TypeError(`${label} must be a non-negative decimal with at most two fractional digits.`);
  }
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}

function gcd(left, right) {
  while (right !== 0n) {
    [left, right] = [right, left % right];
  }
  return left;
}

function addFractions(left, right) {
  const numerator = left.numerator * right.denominator + right.numerator * left.denominator;
  const denominator = left.denominator * right.denominator;
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

function decimalValue({ numerator, denominator }) {
  const wholeAndFraction = (numerator * SCALE_FACTOR) / denominator;
  const whole = wholeAndFraction / SCALE_FACTOR;
  const fraction = String(wholeAndFraction % SCALE_FACTOR).padStart(DECIMAL_SCALE, "0");
  return `${whole}.${fraction}`;
}

function calculateWeightedPercentage(categories) {
  if (!Array.isArray(categories) || categories.length === 0) {
    throw new TypeError("At least one active category is required.");
  }
  let total = { numerator: 0n, denominator: 1n };
  const breakdown = categories.map((category) => {
    const earned = category.assessments.reduce(
      (sum, assessment) => sum + minorUnits(assessment.score, "Earned score"),
      0n
    );
    const possible = category.assessments.reduce(
      (sum, assessment) => sum + minorUnits(assessment.maxScore, "Maximum score"),
      0n
    );
    if (possible <= 0n) throw new TypeError("Every active category must contain an assessment with a positive maximum score.");
    const weight = minorUnits(category.weightPercentage, "Category weight");
    if (weight <= 0n) throw new TypeError("Active category weights must be positive.");
    const contribution = { numerator: earned * weight, denominator: possible * 100n };
    const divisor = gcd(contribution.numerator, contribution.denominator);
    contribution.numerator /= divisor;
    contribution.denominator /= divisor;
    total = addFractions(total, contribution);
    return {
      categoryId: category.id,
      earnedScore: decimalValue({ numerator: earned, denominator: 100n }),
      possibleScore: decimalValue({ numerator: possible, denominator: 100n }),
      categoryPercentage: decimalValue({ numerator: earned * 100n, denominator: possible }),
      weightPercentage: String(category.weightPercentage),
      weightedContribution: decimalValue(contribution)
    };
  });
  return {
    percentage: decimalValue(total),
    exactNumerator: String(total.numerator),
    exactDenominator: String(total.denominator),
    calculationScale: DECIMAL_SCALE,
    categories: breakdown
  };
}

module.exports = { calculateWeightedPercentage, minorUnits, DECIMAL_SCALE };
