cmake_minimum_required(VERSION 4.0)

find_package(cmake-bare REQUIRED PATHS node_modules/cmake-bare)
find_package(cmake-fetch REQUIRED PATHS node_modules/cmake-fetch)
find_package(cmake-harden REQUIRED PATHS node_modules/cmake-harden)

project(bare_bonjour_linux CXX)

fetch_package("github:holepunchto/libjstl#d38e6bb")

add_bare_module(bare_bonjour_linux)

harden(${bare_bonjour_linux})

target_sources(
  ${bare_bonjour_linux}
  PRIVATE
    binding.cc
)

find_package(PkgConfig REQUIRED)
pkg_check_modules(DBUS REQUIRED dbus-1)

target_include_directories(
  ${bare_bonjour_linux}
  PRIVATE
    ${DBUS_INCLUDE_DIRS}
)

target_link_libraries(
  ${bare_bonjour_linux}
  PRIVATE
    jstl
    ${DBUS_LIBRARIES}
)
