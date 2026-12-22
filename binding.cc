#include <assert.h>
#include <bare.h>
#include <dbus/dbus.h>
#include <js.h>
#include <jstl.h>
#include <jstl/std.h>
#include <net/if.h>
#include <string.h>
#include <string>
#include <uv.h>

// One private connection to the system bus, driven by the Bare loop: libdbus
// reports the socket through its watch functions and we poll it. Replies are
// matched by serial in JavaScript, so no call carries a libdbus timeout.
struct bare_bonjour_linux_t {
  DBusConnection *conn;

  uv_poll_t poll;
  uv_async_t async;

  DBusWatch *read;
  DBusWatch *write;

  js_env_t *env;
  js_ref_t *ctx;
  js_ref_t *on_reply;
  js_ref_t *on_signal;

  bool closing;

  int handles;

  js_deferred_teardown_t *teardown;
};

using bare_bonjour_linux__on_reply_fn = js_function_t<void, js_receiver_t, uint32_t, std::string, js_handle_t>;
using bare_bonjour_linux__on_signal_fn = js_function_t<void, js_receiver_t, std::string, std::string, std::string, js_handle_t>;

template <typename... A>
static void
bare_bonjour_linux__call(bare_bonjour_linux_t *self, js_ref_t *ref, A... args) {
  int err;

  js_env_t *env = self->env;

  js_value_t *ctx;
  err = js_get_reference_value(env, self->ctx, &ctx);
  assert(err == 0);

  js_value_t *function;
  err = js_get_reference_value(env, ref, &function);
  assert(err == 0);

  err = js_call_function_with_checkpoint(env, js_function_t<void, js_receiver_t, A...>(function), js_receiver_t(ctx), args...);
  assert(err != js_pending_exception);
}

static js_value_t *
bare_bonjour_linux__decode(js_env_t *env, DBusMessageIter *iter) {
  int err;

  js_value_t *result = nullptr;

  int type = dbus_message_iter_get_arg_type(iter);

  switch (type) {
  case DBUS_TYPE_BYTE:
  case DBUS_TYPE_UINT16:
  case DBUS_TYPE_UINT32: {
    DBusBasicValue value;
    dbus_message_iter_get_basic(iter, &value);
    uint32_t n = type == DBUS_TYPE_BYTE ? value.byt : type == DBUS_TYPE_UINT16 ? value.u16
                                                                               : value.u32;
    err = js_create_uint32(env, n, &result);
    assert(err == 0);
    break;
  }

  case DBUS_TYPE_INT32: {
    dbus_int32_t value;
    dbus_message_iter_get_basic(iter, &value);
    err = js_create_int32(env, value, &result);
    assert(err == 0);
    break;
  }

  case DBUS_TYPE_STRING:
  case DBUS_TYPE_OBJECT_PATH: {
    const char *value;
    dbus_message_iter_get_basic(iter, &value);
    err = js_create_string_utf8(env, reinterpret_cast<const utf8_t *>(value), -1, &result);
    assert(err == 0);
    break;
  }

  case DBUS_TYPE_ARRAY: {
    DBusMessageIter sub;
    dbus_message_iter_recurse(iter, &sub);

    // A byte array becomes a Uint8Array, anything else a JavaScript array.
    if (dbus_message_iter_get_element_type(iter) == DBUS_TYPE_BYTE) {
      const uint8_t *bytes;
      int len;
      dbus_message_iter_get_fixed_array(&sub, &bytes, &len);

      uint8_t *data;
      js_uint8array_t typedarray;
      err = js_create_typedarray(env, len, data, typedarray);
      assert(err == 0);

      if (len > 0) memcpy(data, bytes, len);

      result = static_cast<js_value_t *>(typedarray);
      break;
    }

    err = js_create_array(env, &result);
    assert(err == 0);

    for (uint32_t i = 0; dbus_message_iter_get_arg_type(&sub) != DBUS_TYPE_INVALID; i++) {
      err = js_set_element(env, result, i, bare_bonjour_linux__decode(env, &sub));
      assert(err == 0);

      dbus_message_iter_next(&sub);
    }

    break;
  }

  default:
    err = js_get_null(env, &result);
    assert(err == 0);
  }

  return result;
}

static js_value_t *
bare_bonjour_linux__decode(js_env_t *env, DBusMessage *message) {
  int err;

  js_value_t *result;
  err = js_create_array(env, &result);
  assert(err == 0);

  DBusMessageIter iter;
  if (!dbus_message_iter_init(message, &iter)) return result;

  for (uint32_t i = 0; dbus_message_iter_get_arg_type(&iter) != DBUS_TYPE_INVALID; i++) {
    err = js_set_element(env, result, i, bare_bonjour_linux__decode(env, &iter));
    assert(err == 0);

    dbus_message_iter_next(&iter);
  }

  return result;
}

// Returns false if value doesn't fit the type at signature.
static bool
bare_bonjour_linux__encode(js_env_t *env, DBusMessageIter *iter, DBusSignatureIter *signature, js_value_t *value) {
  int err;

  int type = dbus_signature_iter_get_current_type(signature);

  js_value_type_t value_type;
  err = js_typeof(env, value, &value_type);
  assert(err == 0);

  switch (type) {
  case DBUS_TYPE_BYTE:
  case DBUS_TYPE_UINT16:
  case DBUS_TYPE_UINT32: {
    if (value_type != js_number) return false;

    uint32_t n;
    err = js_get_value_uint32(env, value, &n);
    assert(err == 0);

    DBusBasicValue v;
    if (type == DBUS_TYPE_BYTE) v.byt = n;
    else if (type == DBUS_TYPE_UINT16) v.u16 = n;
    else v.u32 = n;
    return dbus_message_iter_append_basic(iter, type, &v);
  }

  case DBUS_TYPE_INT32: {
    if (value_type != js_number) return false;

    dbus_int32_t v;
    err = js_get_value_int32(env, value, &v);
    assert(err == 0);

    return dbus_message_iter_append_basic(iter, type, &v);
  }

  case DBUS_TYPE_STRING: {
    if (value_type != js_string) return false;

    size_t len;
    err = js_get_value_string_utf8(env, value, nullptr, 0, &len);
    assert(err == 0);

    std::string s(len, '\0');
    err = js_get_value_string_utf8(env, value, reinterpret_cast<utf8_t *>(s.data()), len, nullptr);
    assert(err == 0);

    // libdbus aborts on a string it can't send, so refuse it here first.
    if (strlen(s.c_str()) != len || !dbus_validate_utf8(s.c_str(), nullptr)) return false;

    const char *v = s.c_str();
    return dbus_message_iter_append_basic(iter, type, &v);
  }

  case DBUS_TYPE_ARRAY: {
    DBusSignatureIter element;
    dbus_signature_iter_recurse(signature, &element);

    char *element_signature = dbus_signature_iter_get_signature(&element);

    DBusMessageIter sub;
    bool ok = dbus_message_iter_open_container(iter, type, element_signature, &sub);

    dbus_free(element_signature);

    if (!ok) return false;

    bool is_typedarray;
    err = js_is_typedarray(env, value, &is_typedarray);
    assert(err == 0);

    if (is_typedarray && dbus_signature_iter_get_current_type(&element) == DBUS_TYPE_BYTE) {
      void *data;
      size_t len;
      err = js_get_typedarray_info(env, value, nullptr, &data, &len, nullptr, nullptr);
      assert(err == 0);

      const uint8_t *bytes = static_cast<const uint8_t *>(data);
      ok = dbus_message_iter_append_fixed_array(&sub, DBUS_TYPE_BYTE, &bytes, len);
    } else {
      bool is_array;
      err = js_is_array(env, value, &is_array);
      assert(err == 0);

      uint32_t len = 0;
      if (is_array) {
        err = js_get_array_length(env, value, &len);
        assert(err == 0);
      }

      ok = is_array;

      for (uint32_t i = 0; ok && i < len; i++) {
        js_value_t *item;
        err = js_get_element(env, value, i, &item);
        assert(err == 0);

        ok = bare_bonjour_linux__encode(env, &sub, &element, item);
      }
    }

    if (!ok) {
      dbus_message_iter_abandon_container(iter, &sub);
      return false;
    }

    return dbus_message_iter_close_container(iter, &sub);
  }

  default:
    return false;
  }
}

static void
bare_bonjour_linux__on_close(uv_handle_t *handle) {
  auto self = static_cast<bare_bonjour_linux_t *>(handle->data);

  if (--self->handles > 0) return;

  int err;

  js_env_t *env = self->env;

  js_deferred_teardown_t *teardown = self->teardown;

  err = js_delete_reference(env, self->on_signal);
  assert(err == 0);

  err = js_delete_reference(env, self->on_reply);
  assert(err == 0);

  err = js_delete_reference(env, self->ctx);
  assert(err == 0);

  delete self;

  err = js_finish_deferred_teardown_callback(teardown);
  assert(err == 0);
}

static DBusHandlerResult
bare_bonjour_linux__on_message(DBusConnection *conn, DBusMessage *message, void *data);

// A callback may close the connection while libdbus is dispatching to it.
// That's safe, as dispatch holds a reference of its own until it returns.
static void
bare_bonjour_linux__close(bare_bonjour_linux_t *self) {
  if (self->closing) return;

  self->closing = true;

  DBusConnection *conn = self->conn;

  dbus_connection_set_dispatch_status_function(conn, nullptr, nullptr, nullptr);
  dbus_connection_set_watch_functions(conn, nullptr, nullptr, nullptr, nullptr, nullptr);
  dbus_connection_remove_filter(conn, bare_bonjour_linux__on_message, self);
  dbus_connection_close(conn);
  dbus_connection_unref(conn);

  self->conn = nullptr;

  uv_close(reinterpret_cast<uv_handle_t *>(&self->poll), bare_bonjour_linux__on_close);
  uv_close(reinterpret_cast<uv_handle_t *>(&self->async), bare_bonjour_linux__on_close);
}

static void
bare_bonjour_linux__dispatch(bare_bonjour_linux_t *self) {
  while (!self->closing && dbus_connection_dispatch(self->conn) == DBUS_DISPATCH_DATA_REMAINS) {
  }
}

static DBusHandlerResult
bare_bonjour_linux__on_message(DBusConnection *conn, DBusMessage *message, void *data) {
  auto self = static_cast<bare_bonjour_linux_t *>(data);

  if (self->closing) return DBUS_HANDLER_RESULT_NOT_YET_HANDLED;

  int type = dbus_message_get_type(message);

  if (type != DBUS_MESSAGE_TYPE_METHOD_RETURN && type != DBUS_MESSAGE_TYPE_ERROR && type != DBUS_MESSAGE_TYPE_SIGNAL) {
    return DBUS_HANDLER_RESULT_NOT_YET_HANDLED;
  }

  int err;

  js_env_t *env = self->env;

  js_handle_scope_t *scope;
  err = js_open_handle_scope(env, &scope);
  assert(err == 0);

  js_handle_t args(bare_bonjour_linux__decode(env, message));

  if (type == DBUS_MESSAGE_TYPE_SIGNAL) {
    // The bus stamps every message with the name of its sender, so only one
    // that libdbus makes itself has none.
    const char *sender = dbus_message_get_sender(message);
    const char *interface = dbus_message_get_interface(message);
    const char *member = dbus_message_get_member(message);

    bare_bonjour_linux__call(self, self->on_signal, std::string(sender ? sender : ""), std::string(interface ? interface : ""), std::string(member ? member : ""), args);
  } else {
    const char *error = type == DBUS_MESSAGE_TYPE_ERROR ? dbus_message_get_error_name(message) : nullptr;

    bare_bonjour_linux__call(self, self->on_reply, static_cast<uint32_t>(dbus_message_get_reply_serial(message)), std::string(error ? error : ""), args);
  }

  err = js_close_handle_scope(env, scope);
  assert(err == 0);

  return DBUS_HANDLER_RESULT_HANDLED;
}

static void
bare_bonjour_linux__on_poll(uv_poll_t *handle, int status, int events) {
  auto self = static_cast<bare_bonjour_linux_t *>(handle->data);

  // An error on the socket goes to the read watch, so that libdbus
  // disconnects and queues its Disconnected signal.
  unsigned int flags = status < 0 ? DBUS_WATCH_ERROR | DBUS_WATCH_HANGUP : 0;

  if (self->read && (flags || events & UV_READABLE)) dbus_watch_handle(self->read, flags | DBUS_WATCH_READABLE);
  if (self->write && events & UV_WRITABLE) dbus_watch_handle(self->write, DBUS_WATCH_WRITABLE);

  bare_bonjour_linux__dispatch(self);
}

static void
bare_bonjour_linux__on_async(uv_async_t *handle) {
  bare_bonjour_linux__dispatch(static_cast<bare_bonjour_linux_t *>(handle->data));
}

static void
bare_bonjour_linux__update(bare_bonjour_linux_t *self) {
  int events = 0;

  if (self->read && dbus_watch_get_enabled(self->read)) events |= UV_READABLE;
  if (self->write && dbus_watch_get_enabled(self->write)) events |= UV_WRITABLE;

  int err = events ? uv_poll_start(&self->poll, events, bare_bonjour_linux__on_poll) : uv_poll_stop(&self->poll);
  assert(err == 0);
}

// libdbus watches the one socket of the connection twice, once for reading
// and once for writing, and both share our one poll.
static dbus_bool_t
bare_bonjour_linux__on_add_watch(DBusWatch *watch, void *data) {
  auto self = static_cast<bare_bonjour_linux_t *>(data);

  int fd;
  int err = uv_fileno(reinterpret_cast<uv_handle_t *>(&self->poll), &fd);
  assert(err == 0);

  if (dbus_watch_get_unix_fd(watch) != fd) return false;

  if (dbus_watch_get_flags(watch) & DBUS_WATCH_READABLE) self->read = watch;
  else self->write = watch;

  bare_bonjour_linux__update(self);

  return true;
}

static void
bare_bonjour_linux__on_remove_watch(DBusWatch *watch, void *data) {
  auto self = static_cast<bare_bonjour_linux_t *>(data);

  if (self->read == watch) self->read = nullptr;
  if (self->write == watch) self->write = nullptr;

  bare_bonjour_linux__update(self);
}

static void
bare_bonjour_linux__on_toggle_watch(DBusWatch *watch, void *data) {
  bare_bonjour_linux__update(static_cast<bare_bonjour_linux_t *>(data));
}

// Messages can be queued without the socket being readable, as when a
// blocking call read past its reply, so dispatch on the next loop turn.
static void
bare_bonjour_linux__on_dispatch_status(DBusConnection *conn, DBusDispatchStatus status, void *data) {
  auto self = static_cast<bare_bonjour_linux_t *>(data);

  if (status != DBUS_DISPATCH_DATA_REMAINS) return;

  int err = uv_async_send(&self->async);
  assert(err == 0);
}

static void
bare_bonjour_linux__on_teardown(js_deferred_teardown_t *handle, void *data) {
  bare_bonjour_linux__close(static_cast<bare_bonjour_linux_t *>(data));
}

static js_external_t<bare_bonjour_linux_t>
bare_bonjour_linux_open(
  js_env_t *env,
  js_receiver_t,
  js_object_t ctx,
  bare_bonjour_linux__on_reply_fn on_reply,
  bare_bonjour_linux__on_signal_fn on_signal
) {
  int err;

  DBusError error;
  dbus_error_init(&error);

  DBusConnection *conn = dbus_bus_get_private(DBUS_BUS_SYSTEM, &error);

  int fd = -1;

  if (conn != nullptr && !dbus_connection_get_unix_fd(conn, &fd)) {
    dbus_connection_close(conn);
    dbus_connection_unref(conn);
    conn = nullptr;
  }

  if (conn == nullptr) {
    std::string message = std::string("No system D-Bus: ") + (dbus_error_is_set(&error) ? error.message : "no socket");

    dbus_error_free(&error);

    err = js_throw_error(env, "SERVICE_UNAVAILABLE", message.c_str());
    assert(err == 0);

    return {};
  }

  dbus_connection_set_exit_on_disconnect(conn, false);

  auto self = new bare_bonjour_linux_t();

  self->conn = conn;
  self->env = env;
  self->handles = 2;

  err = js_create_reference(env, static_cast<js_value_t *>(ctx), 1, &self->ctx);
  assert(err == 0);

  err = js_create_reference(env, static_cast<js_value_t *>(on_reply), 1, &self->on_reply);
  assert(err == 0);

  err = js_create_reference(env, static_cast<js_value_t *>(on_signal), 1, &self->on_signal);
  assert(err == 0);

  err = js_add_deferred_teardown_callback(env, bare_bonjour_linux__on_teardown, self, &self->teardown);
  assert(err == 0);

  uv_loop_t *loop;
  err = js_get_env_loop(env, &loop);
  assert(err == 0);

  err = uv_poll_init(loop, &self->poll, fd);
  assert(err == 0);

  self->poll.data = self;

  err = uv_async_init(loop, &self->async, bare_bonjour_linux__on_async);
  assert(err == 0);

  self->async.data = self;

  bool ok = dbus_connection_add_filter(conn, bare_bonjour_linux__on_message, self, nullptr);
  assert(ok);

  ok = dbus_connection_set_watch_functions(conn, bare_bonjour_linux__on_add_watch, bare_bonjour_linux__on_remove_watch, bare_bonjour_linux__on_toggle_watch, self, nullptr);
  assert(ok);

  dbus_connection_set_dispatch_status_function(conn, bare_bonjour_linux__on_dispatch_status, self, nullptr);

  if (dbus_connection_get_dispatch_status(conn) == DBUS_DISPATCH_DATA_REMAINS) {
    err = uv_async_send(&self->async);
    assert(err == 0);
  }

  js_external_t<bare_bonjour_linux_t> result;
  err = js_create_external(env, self, result);
  assert(err == 0);

  return result;
}

// Sends a method call and returns its serial, which the reply carries.
static uint32_t
bare_bonjour_linux_call(
  js_env_t *env,
  js_receiver_t,
  js_external_t<bare_bonjour_linux_t> handle,
  std::string destination,
  std::string path,
  std::string interface,
  std::string member,
  std::string signature,
  js_array_t args
) {
  int err;

  bare_bonjour_linux_t *self;
  err = js_get_value(env, handle, self);
  assert(err == 0);

  if (self->closing) {
    err = js_throw_error(env, nullptr, "Connection closed");
    assert(err == 0);

    return 0;
  }

  DBusMessage *message = dbus_message_new_method_call(destination.c_str(), path.c_str(), interface.c_str(), member.c_str());
  assert(message);

  js_value_t *array = static_cast<js_value_t *>(args);

  uint32_t len;
  err = js_get_array_length(env, array, &len);
  assert(err == 0);

  DBusMessageIter iter;
  dbus_message_iter_init_append(message, &iter);

  DBusSignatureIter types;
  dbus_signature_iter_init(&types, signature.c_str());

  bool ok = true;
  uint32_t i = 0;

  if (!signature.empty()) {
    do {
      js_value_t *value = nullptr;

      if (i < len) {
        err = js_get_element(env, array, i, &value);
        assert(err == 0);
      }

      ok = value != nullptr && bare_bonjour_linux__encode(env, &iter, &types, value);
      i++;
    } while (ok && dbus_signature_iter_next(&types));
  }

  if (!ok || i != len) {
    dbus_message_unref(message);

    err = js_throw_type_error(env, nullptr, ("Arguments do not match the signature " + signature).c_str());
    assert(err == 0);

    return 0;
  }

  dbus_uint32_t serial = 0;
  ok = dbus_connection_send(self->conn, message, &serial);
  assert(ok);

  dbus_message_unref(message);

  return serial;
}

static void
bare_bonjour_linux_close(js_env_t *env, js_receiver_t, js_external_t<bare_bonjour_linux_t> handle) {
  bare_bonjour_linux_t *self;
  int err = js_get_value(env, handle, self);
  assert(err == 0);

  bare_bonjour_linux__close(self);
}

static std::string
bare_bonjour_linux_interface_name(js_env_t *env, js_receiver_t, int32_t index) {
  char name[IF_NAMESIZE];

  if (index <= 0 || if_indextoname(index, name) == nullptr) return std::string();

  return std::string(name);
}

static js_value_t *
bare_bonjour_linux_exports(js_env_t *env, js_value_t *exports) {
  int err;

#define V(name, fn) \
  err = js_set_property<fn>(env, exports, name); \
  assert(err == 0);

  V("open", bare_bonjour_linux_open)
  V("call", bare_bonjour_linux_call)
  V("close", bare_bonjour_linux_close)
  V("interfaceName", bare_bonjour_linux_interface_name)
#undef V

  return exports;
}

BARE_MODULE(bare_bonjour_linux, bare_bonjour_linux_exports)
