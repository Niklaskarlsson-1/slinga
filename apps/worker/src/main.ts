/**
 * Jobbkön och simulatorn i en och samma process. Används där minnet är snålt,
 * som på Renders gratisnivå: vägnätet och adresserna läses då in en gång i stället
 * för två. Nackdelen är att bilarna står still på kartan medan en optimering pågår;
 * simulatorn räknar ut läget från klockan, så de hoppar ikapp efteråt.
 */
import './jobs.ts';
import './simulator.ts';
