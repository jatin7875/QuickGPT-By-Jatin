import React, { useState } from "react";
import Sidebar from "./components/Sidebar";
import { Routes, Route } from "react-router-dom";
import ChatBox from "./components/ChatBox";
import Credits from "./pages/Credits";
import Community from "./pages/Community";
import { assets } from "./assets/assets";
// ❌ REMOVED: unused ISO_8601 import

function App() {
  const [isMenuOpen, setisMenuOpen] = useState(false);
  // ✅ keeping original setter name to avoid logic change

  return (
    <>
      {!isMenuOpen && (
        <img
          src={assets.menu_icon}
          className="absolute top-3 left-3 w-8 h-8 cursor-pointer md:hidden dark:invert"
          // ✅ FIX: removed not-dark:invert
          onClick={() => setisMenuOpen(true)}
          // ✅ FIX: setIsMenuOpen → setisMenuOpen
        />
      )}

      <div className="dark:bg-gradient-to-b from-[#242124] to-[#000000] dark:text-white">
        <div className="flex h-screen w-screen">
          <Sidebar
            isMenuOpen={isMenuOpen}
            setisMenuOpen={setisMenuOpen}
            // ✅ FIX: prop name matches Sidebar
          />

          <Routes>
            <Route path="/" element={<ChatBox />} />
            <Route path="/credits" element={<Credits />} />
            <Route path="/community" element={<Community />} />
          </Routes>
        </div>
      </div>
    </>
  );
}

export default App;
