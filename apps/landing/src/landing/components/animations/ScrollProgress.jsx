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
        background: 'linear-gradient(90deg, #00ffb2, #3dff00)',
        boxShadow: '0 0 12px rgba(46, 255, 110, 0.7)',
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
