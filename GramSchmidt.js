import { ExponentialCost, FirstFreeCost, CustomCost } from "./api/Costs";
import { Localization } from "./api/Localization";
import { BigNumber } from "./api/BigNumber";
import { theory } from "./api/Theory";
import { Utils } from "./api/Utils";

/*
 * GRAM-SCHMIDT CUSTOM THEORY (v10 - Standard Custom Theory Curve)
 * ----------------------------------------------------------------
 * Core mathematical theme:
 *   We orthogonalize {1, x, x^2, ...} on L2([-1, 1]) to obtain Legendre polynomials.
 *   Their normalization factor grows exponentially with dimension n:
 *
 *       N(n) = sqrt(2n + 1) * (2n)! / ( 2^n * (n!)^2 ) ~ sqrt(2 / pi) * 2^n
 *
 * Pacing modeled after established custom theories:
 *   - Smooth early/mid-game progression with no runaway past e10.
 *   - Dynamic projection gamma and precision beta add run-to-run depth after publishing.
 *   - Progressive late-game slowdown past e400 so rho = 1e1000 acts as a steep wall.
 */

// Unique theory ID used by Exponential Idle to save progress
var id = "gram_schmidt_ct_v10";

// Theory name displayed in the custom theories list
var name = "Gram-Schmidt";

// Short description shown in the theory selection card
var description =
    "Orthogonalize 1, x, x^2, ... step by step. " +
    "Balanced custom theory pacing: no e10 runaway, smooth mid-game, " +
    "and a steep late-game wall well before e1000.";

// Author name shown in theory details
var authors = "Mathéo48";

// Incrementing version number for tracking script updates
var version = 10;

// Primary currency (rho) and normal upgrade references
var currency;
var c1, c2, n, betaUpgrade;

// Milestone upgrade references
var nExp, c1Exp, unlockGamma, gammaExp, unlockBeta, dampingMilestone;

// Dynamic state variable: starts at 1 and grows during each run until publish
var gamma = BigNumber.ONE;

// ---- Pacing constants modeled on custom theory curves ----
var TAU_POWER = 0.7;         // tau = (max rho)^0.7 for responsive tau growth
var PUB_POWER = 0.12;        // Publication multiplier exponent
var N_EXP_STEP = 0.03;       // +0.03 to N(n) exponent per milestone level (4 levels -> +0.12)
var C1_EXP_STEP = 0.05;      // +0.05 to c1 exponent per milestone level (4 levels -> +0.20)
var GAMMA_EXP_STEP = 0.05;   // +0.05 to gamma exponent per milestone level (4 levels -> +0.20)
var DAMPING_STEP = 0.10;     // Reduces dimensional damping exponent by 0.10 per level (3 levels)

// Initializes currency, upgrades, permanent upgrades, milestones, and initial visibility
var init = () =>
{
    // Create the theory's main currency (displayed as \rho)
    currency = theory.createCurrency();

    // Normal upgrade 0: c1 (starts at 0 at level 0, then uses a stepwise power sum)
    {
        let getDesc = (level) => "c_1 = " + getC1(level).toString(0);
        c1 = theory.createUpgrade(0, currency, new FirstFreeCost(new ExponentialCost(8, Math.log2(1.62))));
        c1.getDescription = (_) => Utils.getMath(getDesc(c1.level));
        c1.getInfo = (amount) => Utils.getMathTo(getDesc(c1.level), getDesc(c1.level + amount));
    }

    // Normal upgrade 1: c2 = 2^level
    {
        let getDesc = (level) => "c_2 = 2^{" + level + "}";
        let getInfo = (level) => "c_2 = " + getC2(level).toString(0);
        c2 = theory.createUpgrade(1, currency, new ExponentialCost(75, Math.log2(7.3)));
        c2.getDescription = (_) => Utils.getMath(getDesc(c2.level));
        c2.getInfo = (amount) => Utils.getMathTo(getInfo(c2.level), getInfo(c2.level + amount));
    }

    // Normal upgrade 2: dimension n
    {
        let getDesc = (level) => "n = " + level;
        let getInfo = (level) => "N = " + getN(level).toString(2);
        n = theory.createUpgrade(2, currency, new ExponentialCost(1000, Math.log2(9.5)));
        n.getDescription = (_) => Utils.getMath(getDesc(n.level));
        n.getInfo = (amount) => Utils.getMathTo(getInfo(n.level), getInfo(n.level + amount));
    }

    // Normal upgrade 3: beta (precision / reorthogonalization factor, unlocked after gamma)
    {
        let getDesc = (level) => "\\beta = " + getBeta(level).toString(2);
        betaUpgrade = theory.createUpgrade(3, currency, new ExponentialCost(1e11, Math.log2(6.8)));
        betaUpgrade.getDescription = (_) => Utils.getMath(getDesc(betaUpgrade.level));
        betaUpgrade.getInfo = (amount) => Utils.getMathTo(getDesc(betaUpgrade.level), getDesc(betaUpgrade.level + amount));
    }

    // Standard permanent upgrades: Publish, Buy All, and Auto-Buyer
    theory.createPublicationUpgrade(0, currency, 1e8);
    theory.createBuyAllUpgrade(1, currency, 1e11);
    theory.createAutoBuyerUpgrade(2, currency, 1e16);

    // Milestone thresholds in log10(tau): starts at e6 and steps by 13 (6, 19, 32, 45, ...)
    theory.setMilestoneCost(new CustomCost((level) =>
    {
        return BigNumber.from(Math.round(6 + 13 * level));
    }));

    // Milestone 0: raises the exponent of normalization factor N(n) (4 levels)
    {
        nExp = theory.createMilestoneUpgrade(0, 4);
        nExp.description = Localization.getUpgradeIncCustomExpDesc("N", N_EXP_STEP.toString());
        nExp.info = Localization.getUpgradeIncCustomExpInfo("N", N_EXP_STEP.toString());
        nExp.boughtOrRefunded = (_) => { updateAvailability(); theory.invalidatePrimaryEquation(); };
    }

    // Milestone 1: raises the exponent of c1 (4 levels)
    {
        c1Exp = theory.createMilestoneUpgrade(1, 4);
        c1Exp.description = Localization.getUpgradeIncCustomExpDesc("c_1", C1_EXP_STEP.toString());
        c1Exp.info = Localization.getUpgradeIncCustomExpInfo("c_1", C1_EXP_STEP.toString());
        c1Exp.boughtOrRefunded = (_) => { updateAvailability(); theory.invalidatePrimaryEquation(); };
    }

    // Milestone 2: unlocks the dynamic projection factor gamma first (1 level)
    {
        unlockGamma = theory.createMilestoneUpgrade(2, 1);
        unlockGamma.description = Utils.getMath("\\text{Unlock projection factor } \\gamma ");
        unlockGamma.info = "Unlocks dynamic projection term gamma";
        unlockGamma.boughtOrRefunded = (_) => { updateAvailability(); theory.invalidatePrimaryEquation(); theory.invalidateSecondaryEquation(); };
    }

    // Milestone 3: raises the exponent of gamma once unlocked (4 levels)
    {
        gammaExp = theory.createMilestoneUpgrade(3, 4);
        gammaExp.description = Localization.getUpgradeIncCustomExpDesc("\\gamma ", GAMMA_EXP_STEP.toString());
        gammaExp.info = Localization.getUpgradeIncCustomExpInfo("\\gamma ", GAMMA_EXP_STEP.toString());
        gammaExp.boughtOrRefunded = (_) => { updateAvailability(); theory.invalidatePrimaryEquation(); };
    }

    // Milestone 4: unlocks beta upgrade to accelerate gamma growth (1 level)
    {
        unlockBeta = theory.createMilestoneUpgrade(4, 1);
        unlockBeta.description = Utils.getMath("\\text{Unlock precision } \\beta \\text{ in } \\dot{\\gamma}");
        unlockBeta.info = "Unlocks beta upgrade to boost gamma growth";
        unlockBeta.boughtOrRefunded = (_) => { updateAvailability(); theory.invalidateSecondaryEquation(); };
    }

    // Milestone 5: reduces dimensional damping exponent (3 levels, floored at 0.20)
    {
        dampingMilestone = theory.createMilestoneUpgrade(5, 3);
        dampingMilestone.description = Utils.getMath("\\text{Reduce } n\\text{-damping by } " + DAMPING_STEP.toFixed(2));
        dampingMilestone.info = "Lowers dimensional damping exponent";
        dampingMilestone.boughtOrRefunded = (_) => { theory.invalidatePrimaryEquation(); };
    }

    // Apply initial milestone/upgrade visibility rules
    updateAvailability();
}

// Updates which milestones and upgrades are visible based on current progression
var updateAvailability = () =>
{
    c1Exp.isAvailable = nExp.level > 0;
    unlockGamma.isAvailable = nExp.level >= 1;
    gammaExp.isAvailable = unlockGamma.level > 0;
    unlockBeta.isAvailable = gammaExp.level >= 1;
    dampingMilestone.isAvailable = unlockBeta.level > 0;
    betaUpgrade.isAvailable = unlockBeta.level > 0;
}

// Called right after publishing: resets gamma back to 1 and refreshes secondary equation
var postPublish = () =>
{
    gamma = BigNumber.ONE;
    theory.invalidateSecondaryEquation();
}

// Returns the current exponent on the dimensional damping denominator (clamped at 0.20)
var getDampingExponent = () =>
{
    let base = 0.50 - DAMPING_STEP * dampingMilestone.level;
    return Math.max(0.20, base);
}

// Computes the damping factor in the denominator: (1 + 0.08 * n)^dampingExponent
var getDampingFactor = () =>
{
    let denom = BigNumber.ONE + BigNumber.from(0.08) * BigNumber.from(n.level);
    return denom.pow(BigNumber.from(getDampingExponent()));
}

// Called repeatedly by the game engine to advance simulation time by dt
var tick = (elapsedTime, multiplier) =>
{
    let dt = BigNumber.from(elapsedTime * multiplier);
    let bonus = theory.publicationMultiplier;

    let c1Val = getC1(c1.level).pow(getC1Exponent(c1Exp.level));
    let c2Val = getC2(c2.level);
    let nVal = getN(n.level).pow(getNExponent(nExp.level));
    let damping = getDampingFactor();

    // Default gamma multiplier is 1 until gamma is unlocked and dimension n > 0
    let gammaTerm = BigNumber.ONE;
    if (unlockGamma.level > 0 && n.level > 0)
    {
        let betaFactor = unlockBeta.level > 0 ? getBeta(betaUpgrade.level) : BigNumber.ONE;
        let nFactor = BigNumber.from(Math.sqrt(n.level + 1));

        // Safe BigNumber log10 coupling from c1 so very large values never overflow JS numbers
        let c1Log10 = c1Val.max(BigNumber.ONE).log10();
        let c1Coupling = BigNumber.ONE + c1Log10.max(BigNumber.ZERO) * BigNumber.from(0.35);

        // Smooth sublinear saturation on gamma' so runs build momentum cleanly
        let slowDown = BigNumber.ONE + BigNumber.from(0.16) * gamma.pow(BigNumber.from(0.50));

        let gammaDot = (betaFactor * nFactor * c1Coupling) / slowDown;
        gamma += dt * gammaDot;

        gammaTerm = gamma.pow(getGammaExponent(gammaExp.level));
    }

    // Accumulate main currency rho
    currency.value += dt * bonus * ((c1Val * c2Val * nVal * gammaTerm) / damping);
}

// Builds the primary equation displayed at the top of the theory screen
var getPrimaryEquation = () =>
{
    let num = "c_1";
    if (c1Exp.level > 0) num += "^{" + getC1ExponentNumber(c1Exp.level).toFixed(2) + "}";

    num += " c_2 N";
    if (nExp.level > 0) num += "^{" + getNExponentNumber(nExp.level).toFixed(2) + "}";

    if (unlockGamma.level > 0)
    {
        num += " \\gamma ";
        if (gammaExp.level > 0) num += "^{" + getGammaExponentNumber(gammaExp.level).toFixed(2) + "}";
    }

    let den = "(1 + 0.08n)^{" + getDampingExponent().toFixed(2) + "}";
    return "\\dot{\\rho} = \\frac{" + num + "}{" + den + "}";
}

// Builds the secondary equation showing N(n), tau formula, and gamma' when unlocked
var getSecondaryEquation = () =>
{
    let line1 = "N(n) = \\sqrt{2n+1}\\,\\frac{(2n)!}{2^n\\,(n!)^2}";
    let line2 = theory.latexSymbol + " = (\\max\\rho)^{" + TAU_POWER + "}";
    if (unlockGamma.level > 0)
    {
        let gammaEq = unlockBeta.level > 0
            ? "\\dot{\\gamma} = \\frac{\\beta \\sqrt{n+1}\\,(1 + 0.35\\log_{10} c_1)}{1 + 0.16\\gamma^{0.50}}"
            : "\\dot{\\gamma} = \\frac{\\sqrt{n+1}\\,(1 + 0.35\\log_{10} c_1)}{1 + 0.16\\gamma^{0.50}}";
        line2 += "\\quad " + gammaEq;
    }
    return "\\begin{matrix}" + line1 + "\\\\" + line2 + "\\end{matrix}";
}

// Publication multiplier formula text and actual value calculation
var getPublicationMultiplierFormula = (symbol) => "\\frac{{" + symbol + "}^{" + PUB_POWER + "}}{3}";
var getPublicationMultiplier = (tau) => tau.pow(PUB_POWER) / BigNumber.THREE;

// Tau calculation and inverse currency estimate
var getTau = () => currency.value.pow(BigNumber.from(TAU_POWER));
var getCurrencyFromTau = (tau) => [tau.max(BigNumber.ONE).pow(1 / TAU_POWER), currency.symbol];

// Value used to plot the theory's 2D progress graph
var get2DGraphValue = () =>
    currency.value.sign * (BigNumber.ONE + currency.value.abs()).log10().toNumber();

// ---- Upgrade value functions ----
// c1 starts at 0 at level 0 and follows the stepwise power sum from level 1 onward
var getC1 = (level) => level === 0 ? BigNumber.ZERO : Utils.getStepwisePowerSum(level, 2, 10, 1);
var getC2 = (level) => BigNumber.TWO.pow(level);
var getBeta = (level) => BigNumber.ONE + BigNumber.from(0.42) * BigNumber.from(level);

// Cached log10(N(n)) via recurrence ratio sqrt((2k+1)(2k+3)) / (k+1)
var logNCache = [0];
var getLogN = (level) =>
{
    while (logNCache.length <= level)
    {
        let k = logNCache.length - 1;
        logNCache.push(logNCache[k] + 0.5 * Math.log10((2 * k + 1) * (2 * k + 3)) - Math.log10(k + 1));
    }
    return logNCache[level];
}
var getN = (level) => BigNumber.from(10).pow(getLogN(level));

// Exponent helpers (float for LaTeX formatting, BigNumber for BigNumber.pow)
var getC1ExponentNumber = (level) => 1 + C1_EXP_STEP * level;
var getNExponentNumber = (level) => 1 + N_EXP_STEP * level;
var getGammaExponentNumber = (level) => 1 + GAMMA_EXP_STEP * level;

var getC1Exponent = (level) => BigNumber.from(getC1ExponentNumber(level));
var getNExponent = (level) => BigNumber.from(getNExponentNumber(level));
var getGammaExponent = (level) => BigNumber.from(getGammaExponentNumber(level));

init();
