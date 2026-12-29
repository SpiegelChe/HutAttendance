import { ReactNode, useEffect, useRef, useState } from "react";
import { useNavigate, useLocation } from "react-router";
import { useAuth } from "../context/AuthContext";
import { useInactivityLogout } from "../hooks/useInactivityLogout";
import {
  LogOut,
  Menu,
  X,
  Home,
  ClipboardCheck,
  UserPlus,
  UserCheck,
  Search,
  BarChart3,
  GraduationCap,
  User,
  Calendar,
  FileText,
  FolderOpen,
  Clock,
} from "lucide-react";
import logo from "../../../assets/logo.png";

interface LayoutProps {
  children: ReactNode;
  title?: string;
  showSidebar?: boolean;
}

export function Layout({
  children,
  title,
  showSidebar = true,
}: LayoutProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout, isAuthenticated } = useAuth();
  const logoutInProgress = useRef(false);
  const warningDialog = useRef<HTMLDialogElement>(null);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window === "undefined"
      ? true
      : window.matchMedia("(min-width: 1536px)").matches,
  );

  // Default to the compact menu when the viewport becomes constrained, while
  // still allowing the user to expand or collapse it manually at any size.
  useEffect(() => {
    const wideViewport = window.matchMedia("(min-width: 1536px)");
    const handleViewportChange = (event: MediaQueryListEvent) => {
      setSidebarOpen(event.matches);
    };

    wideViewport.addEventListener("change", handleViewportChange);
    return () =>
      wideViewport.removeEventListener(
        "change",
        handleViewportChange,
      );
  }, []);

  const handleLogout = async () => {
    if (logoutInProgress.current) return;
    logoutInProgress.current = true;
    setIsLoggingOut(true);
    setLogoutError(false);
    try {
      await logout();
      navigate("/login", { replace: true });
    } catch {
      setLogoutError(true);
    } finally {
      logoutInProgress.current = false;
      setIsLoggingOut(false);
    }
  };

  // Auto-logout after 10 minutes of inactivity; warns the user at 9 minutes.
  const { showWarning, secondsLeft, stayLoggedIn } = useInactivityLogout(
    handleLogout,
    isAuthenticated,
  );

  useEffect(() => {
    const dialog = warningDialog.current;
    if (!showWarning || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [showWarning]);

  const handleHome = () => {
    if (user?.role === "Participant") {
      navigate("/participant-dashboard");
    } else {
      navigate("/dashboard");
    }
    setMobileMenuOpen(false);
  };

  const navigateTo = (path: string) => {
    navigate(path);
    setMobileMenuOpen(false);
  };

  const isActive = (path: string) => {
    // Handle query parameters for more accurate active state
    if (path.includes("?")) {
      return location.pathname + location.search === path;
    }
    return location.pathname === path;
  };
  const isDashboard =
    location.pathname === "/" ||
    location.pathname === "/dashboard" ||
    location.pathname === "/participant-dashboard";

  const staffMenuItems = [
    {
      path: "home",
      icon: Home,
      label: "Home",
      color: "gray",
      action: "home",
    },
    {
      path: "/attendance",
      icon: ClipboardCheck,
      label: "Mark Attendance",
      color: "blue",
    },
    {
      path: "/add-participant-multistep",
      icon: UserPlus,
      label: "Register Participant",
      color: "green",
      managerOnly: true,
    },
    {
      path: "/add-to-program",
      icon: UserCheck,
      label: "Add to Program",
      color: "purple",
      managerOnly: true,
    },
    {
      path: "/search",
      icon: Search,
      label: "Find Participant",
      color: "orange",
      adminOnly: true,
    },
    {
      path: "/reports",
      icon: BarChart3,
      label: "View Reports",
      color: "teal",
      adminOnly: true,
    },
    {
      path: "/programs",
      icon: FolderOpen,
      label: "Manage Programs",
      color: "gray",
      adminOnly: true,
    },
    {
      path: "/training",
      icon: GraduationCap,
      label: "Staff Training",
      color: "indigo",
    },
  ];

  const participantMenuItems = [
    {
      path: "home",
      icon: Home,
      label: "Home",
      color: "gray",
      action: "home",
    },
    {
      path: "/participant/profile",
      icon: User,
      label: "My Profile",
      color: "blue",
    },
    {
      path: "/participant/events",
      icon: Calendar,
      label: "Register for Events",
      color: "green",
    },
    {
      path: "/participant/records",
      icon: FileText,
      label: "My Records",
      color: "purple",
    },
  ];

  // Filter menu items based on role
  const getFilteredMenuItems = () => {
    if (user?.role === "Participant") {
      return participantMenuItems;
    }

    // For staff - only Mark Attendance and Staff Training
    if (user?.role === "staff") {
      return staffMenuItems.filter(
        (item) => !item.managerOnly && !item.adminOnly,
      );
    }

    // For manager - Staff + Register Participant + Add to Program
    if (user?.role === "manager") {
      return staffMenuItems.filter((item) => !item.adminOnly);
    }

    // For admin - full access
    return staffMenuItems;
  };

  const menuItems = getFilteredMenuItems();

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-blue-50 print:bg-white">
      {/* Header */}
      <header className="bg-gradient-to-r from-blue-600 to-blue-700 shadow-lg">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-20 md:h-24">
            {/* Left Side - Logo and Title */}
            <button
              type="button"
              onClick={handleHome}
              className="flex items-center gap-3 md:gap-4 rounded-lg transition-opacity hover:opacity-90"
              aria-label="Go to dashboard"
            >
              <img
                src={logo}
                alt="The Hut Community Centre Logo"
                className="h-12 md:h-16 w-auto"
              />
              <h1 className="text-base md:text-2xl lg:text-3xl font-bold text-white whitespace-nowrap hidden sm:block">
                The Hut Participation Portal
              </h1>
            </button>

            {/* Right Side - User Info & Logout */}
            <div className="flex items-center gap-3 md:gap-4">
              {user && (
                <div className="hidden lg:flex items-center gap-3 text-base text-white/90">
                  <span className="font-semibold">
                    {user.name}
                  </span>
                  <span className="text-white/60">|</span>
                  <span className="text-white/80">
                    {user.role}
                  </span>
                </div>
              )}
              <button
                type="button"
                onClick={handleLogout}
                disabled={isLoggingOut}
                aria-label={isLoggingOut ? "Logging out" : "Logout"}
                className="flex items-center gap-2 px-5 py-3 text-base font-semibold bg-red-600 text-white hover:bg-red-700 rounded-lg transition-colors shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-wait"
              >
                <LogOut size={20} />
                <span className="hidden sm:inline">Logout</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      {logoutError && !showWarning && (
        <p role="alert" className="border-b border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          Couldn’t log out. Please try again.
        </p>
      )}

      <div className="flex">
        {/* Left Sidebar - Only show on non-dashboard pages */}
        {!isDashboard && showSidebar && (
          <>
            {/* Desktop Sidebar */}
            <aside
              className={`hidden shrink-0 bg-white shadow-lg transition-all duration-300 lg:block ${
                sidebarOpen ? "w-72" : "w-20"
              }`}
            >
              <div className="sticky top-0 h-screen overflow-y-auto">
                {/* Toggle Button */}
                <div className="border-b border-gray-200 p-4">
                  <button
                    onClick={() => setSidebarOpen(!sidebarOpen)}
                    className="w-full flex items-center justify-center p-3 rounded-lg hover:bg-gray-100 transition-colors"
                    aria-label={
                      sidebarOpen
                        ? "Collapse navigation menu"
                        : "Expand navigation menu"
                    }
                    aria-expanded={sidebarOpen}
                    aria-controls="desktop-navigation"
                  >
                    {sidebarOpen ? (
                      <X size={24} className="text-gray-700" />
                    ) : (
                      <Menu
                        size={24}
                        className="text-gray-700"
                      />
                    )}
                  </button>
                </div>

                {/* Navigation Menu */}
                <nav
                  id="desktop-navigation"
                  className={sidebarOpen ? "p-4" : "p-2 pt-4"}
                >
                  <div className="space-y-2">
                    {menuItems.map((item) => {
                      const Icon = item.icon;
                      const active = isActive(item.path);
                      const handleClick =
                        item.action === "home"
                          ? handleHome
                          : () => navigateTo(item.path);
                      return (
                        <button
                          key={item.path}
                          onClick={handleClick}
                          className={`w-full flex items-center gap-4 py-4 rounded-xl transition-all font-semibold text-left ${
                            active
                              ? "bg-blue-600 text-white shadow-lg"
                              : "bg-gray-50 text-gray-700 hover:bg-gray-100"
                          } ${
                            sidebarOpen
                              ? "justify-start px-4"
                              : "justify-center px-3"
                          }`}
                          aria-label={item.label}
                          title={item.label}
                        >
                          <Icon
                            size={24}
                            className={
                              sidebarOpen
                                ? "shrink-0"
                                : "mx-auto shrink-0"
                            }
                          />
                          {sidebarOpen && (
                            <span className="text-base">
                              {item.label}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </nav>
              </div>
            </aside>

            {/* Mobile Sidebar Overlay */}
            {mobileMenuOpen && (
              <div
                className="lg:hidden fixed inset-0 z-50 bg-black bg-opacity-50"
                onClick={() => setMobileMenuOpen(false)}
              >
                <div
                  className="bg-white w-80 h-full shadow-2xl p-6"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between mb-6">
                    <h2 className="text-2xl font-bold text-gray-900">
                      Menu
                    </h2>
                    <button
                      onClick={() => setMobileMenuOpen(false)}
                      className="p-2 rounded-lg hover:bg-gray-100"
                    >
                      <X size={28} className="text-gray-700" />
                    </button>
                  </div>

                  {user && (
                    <div className="px-4 py-4 bg-blue-50 rounded-xl mb-6 border-2 border-blue-200">
                      <div className="font-bold text-gray-900">
                        {user.name}
                      </div>
                      <div className="text-gray-600">
                        {user.role}
                      </div>
                    </div>
                  )}

                  <nav className="space-y-3">
                    {menuItems.map((item) => {
                      const Icon = item.icon;
                      const active = isActive(item.path);
                      const handleClick =
                        item.action === "home"
                          ? handleHome
                          : () => navigateTo(item.path);
                      return (
                        <button
                          key={item.path}
                          onClick={handleClick}
                          className={`w-full flex items-center gap-4 px-5 py-4 rounded-xl transition-all font-semibold text-left ${
                            active
                              ? "bg-blue-600 text-white shadow-lg"
                              : "bg-gray-50 text-gray-700 hover:bg-gray-100"
                          }`}
                        >
                          <Icon size={24} />
                          <span className="text-lg">
                            {item.label}
                          </span>
                        </button>
                      );
                    })}
                  </nav>
                </div>
              </div>
            )}

            {/* Mobile Menu Toggle Button */}
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden fixed bottom-6 right-6 p-4 bg-blue-600 text-white rounded-full shadow-2xl hover:bg-blue-700 transition-colors z-40"
            >
              <Menu size={28} />
            </button>
          </>
        )}

        {/* Main Content */}
        <main
          className={`min-w-0 flex-1 ${!isDashboard && showSidebar ? "lg:ml-0" : ""} max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 w-full`}
        >
          {title && (
            <div className="mb-8 print:hidden">
              <h2 className="text-3xl md:text-4xl font-bold text-gray-900">
                {title}
              </h2>
            </div>
          )}
          {children}
        </main>
      </div>

      {/* Inactivity warning overlay — shown 1 minute before auto-logout */}
      {showWarning && (
        <dialog
          ref={warningDialog}
          aria-labelledby="timeout-title"
          aria-describedby="timeout-description"
          onCancel={(event) => event.preventDefault()}
          className="fixed inset-0 m-auto max-h-[calc(100%_-_2rem)] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto bg-transparent p-0 backdrop:bg-black/60"
        >
          <div className="bg-white rounded-3xl shadow-2xl p-8 md:p-12 w-full max-w-md text-center">
            <div className="flex justify-center mb-6">
              <div className="relative">
                <Clock className="text-amber-500" size={64} />
                {/* Pulsing ring to draw attention */}
                <span className="absolute inset-0 rounded-full motion-safe:animate-ping bg-amber-400 opacity-30" />
              </div>
            </div>

            <h2 id="timeout-title" className="text-2xl md:text-3xl font-bold text-gray-900 mb-3">
              Still there?
            </h2>
            <p id="timeout-description" className="text-lg md:text-xl text-gray-600 mb-2">
              {secondsLeft > 0 ? "You will be logged out automatically due to inactivity in:" : "Your session has timed out."}
            </p>

            {/* Countdown number — large for senior users */}
            {secondsLeft > 0 && (
              <p className="text-6xl font-bold text-amber-700 my-6 tabular-nums">
                {secondsLeft}s
              </p>
            )}

            {secondsLeft > 0 && (
              <p className="text-base text-gray-600 mb-8">
                Choose Stay Logged In to continue your session.
              </p>
            )}
            {logoutError && (
              <p role="alert" className="my-4 text-sm text-red-800">
                Couldn’t log out. Please try again.
              </p>
            )}

            <div className="space-y-4">
              <button
                type="button"
                onClick={() => {
                  setLogoutError(false);
                  stayLoggedIn();
                }}
                disabled={isLoggingOut || secondsLeft === 0}
                className="w-full py-5 text-xl font-bold text-white rounded-xl shadow-lg transition-colors bg-gradient-to-r from-blue-700 to-purple-700 hover:from-blue-800 hover:to-purple-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-60"
              >
                Stay Logged In
              </button>
              <button
                type="button"
                onClick={handleLogout}
                disabled={isLoggingOut}
                className="w-full py-4 text-lg font-semibold text-red-700 border-2 border-red-300 rounded-xl hover:bg-red-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:cursor-wait"
              >
                {isLoggingOut ? "Logging out…" : "Log Out Now"}
              </button>
            </div>
          </div>
        </dialog>
      )}
    </div>
  );
}
