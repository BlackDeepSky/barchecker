import { Route, Routes } from 'react-router-dom'
import BarAuthGate from './components/BarAuthGate'
import PublicMenu from './barchecker/PublicMenu'
import PublicQr from './barchecker/PublicQr'
import BarCheckerAdmin from './barchecker/Admin'

export default function App() {
  return (
    <Routes>
      <Route path="/menu" element={<PublicMenu />} />
      <Route path="/menu/qr" element={<PublicQr />} />
      <Route path="*" element={<BarAuthGate><BarCheckerAdmin /></BarAuthGate>} />
    </Routes>
  )
}
