import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import { AuthProvider } from './auth/AuthContext';
import { DialogHost } from './components/dialogs';
import { Layout } from './components/Layout';
import { EditorPage } from './editor/EditorPage';
import { LoginPage, SignupPage } from './pages/AuthPages';
import { ClassDetailPage, ClassesPage } from './pages/ClassPages';
import { HomePage } from './pages/HomePage';
import { HardwarePage, NotFoundPage, SettingsPage, TutorialsPage } from './pages/OtherPages';
import { ExplorePage, MyStuffPage, ProfilePage, ProjectPage } from './pages/ProjectPages';
import './styles/global.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/editor" element={<EditorPage />} />
          <Route path="/projects/:id/edit" element={<EditorPage />} />
          <Route path="/tutorials/:tutorialId" element={<EditorPage />} />
          <Route element={<Layout />}>
            <Route index element={<HomePage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/signup" element={<SignupPage />} />
            <Route path="/tutorials" element={<TutorialsPage />} />
            <Route path="/explore" element={<ExplorePage />} />
            <Route path="/hardware" element={<HardwarePage />} />
            <Route path="/mystuff" element={<MyStuffPage />} />
            <Route path="/projects/:id" element={<ProjectPage />} />
            <Route path="/users/:username" element={<ProfilePage />} />
            <Route path="/classes" element={<ClassesPage />} />
            <Route path="/classes/:id" element={<ClassDetailPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
        <DialogHost />
      </BrowserRouter>
    </AuthProvider>
  </StrictMode>,
);
