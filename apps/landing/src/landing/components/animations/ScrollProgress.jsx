import { motion, useScroll } from 'framer-motion'

const ScrollProgress = () => {
  const { scrollYProgress } = useScroll()

  return (
    <motion.div
      aria-hidden
      style={{
        scaleX: scrollYProgress,
        transformOrigin: 'left',
        height: 3,
        background: 'linear-gradient(90deg, #5ccfcb, #097475)',
        boxShadow: '0 0 12px rgba(32, 201, 192, 0.7)',
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        zIndex: 999,
        pointerEvents: 'none',
      }}
    />
  )
}

export default ScrollProgress
