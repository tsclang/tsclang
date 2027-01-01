#include "runtime.h"
#include "std/net.h"

typedef struct { int32_t _state; bool _done; TscSocket sock; TscSocketReadLineAwaitable _await_0; TscSocketWriteAwaitable _await_1; TscSocketReadLineAwaitable _await_2; } handle_state;

static void handle_poll(handle_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = tsc_socket_readline_async(&self->sock);
            self->_state = 1;
            /* fall through */
        case 1:
            tsc_socket_readline_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            self->_await_1 = tsc_socket_write_async(&self->sock, STR_LIT("ok\n"));
            self->_state = 2;
            /* fall through */
        case 2:
            tsc_socket_write_poll(&self->_await_1);
            if (!self->_await_1._done) return;
            self->_await_2 = tsc_socket_readline_async(&self->sock);
            self->_state = 3;
            /* fall through */
        case 3:
            tsc_socket_readline_poll(&self->_await_2);
            if (!self->_await_2._done) return;
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; bool _done;
    String name;
    TscSocket sock;
    opt_String echoed;
    TscConnectAwaitable _await_0;
    TscSocketWriteAwaitable _await_1;
    TscSocketReadLineAwaitable _await_2;
} client_state;

static void client_poll(client_state *self) {
    switch (self->_state) {
        case 0:
            tsc_string_retain(self->name);
            String _tmp_0 = tsc_string_concat(self->name, STR_LIT("-start"));
            tsc_out_string(_tmp_0);
            tsc_out_ch('\n');
            tsc_string_release(_tmp_0);
            self->_await_0 = tsc_net_connect_async(STR_LIT("127.0.0.1"), 9090);
            self->_state = 1;
            /* fall through */
        case 1:
            tsc_net_connect_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            self->sock = self->_await_0._result;
            self->_await_1 = tsc_socket_write_async(&self->sock, tsc_string_concat(self->name, STR_LIT("\n")));
            self->_state = 2;
            /* fall through */
        case 2:
            tsc_socket_write_poll(&self->_await_1);
            if (!self->_await_1._done) return;
            self->_await_2 = tsc_socket_readline_async(&self->sock);
            self->_state = 3;
            /* fall through */
        case 3:
            tsc_socket_readline_poll(&self->_await_2);
            if (!self->_await_2._done) return;
            self->echoed = tsc_socket_readline_take(&self->_await_2);
            if (self->echoed.has_value) {
                tsc_out_str("ok-done\n");
            }
            tsc_socket_close(&self->sock);
            goto _cleanup;
        _cleanup:
            tsc_string_release(self->name);
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; bool _done;
    TscTcpServer srv;
    int32_t served;
    TscSocket sock;
    TscServerAcceptAwaitable _await_0;
} server_state;
static handle_state _bg_task_0;
static bool _bg_task_0_started;
static handle_state _bg_task_1;
static bool _bg_task_1_started;

static void server_poll(server_state *self) {
    switch (self->_state) {
        case 0:
            self->srv = tsc_net_server_open(9090);
            self->served = 0;
            self->_state = 1;
            /* fall through */
case_1:
        case 1:
            if (!(self->served < 2)) { goto while_1_end; }
            self->_await_0 = tsc_server_accept_async(&self->srv);
            self->_state = 2;
            /* fall through */
        case 2:
            tsc_server_accept_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            self->sock = self->_await_0._result;
            if (self->served == 0) {
                self->_state = 3;
        case 3:
                if (_bg_task_0_started && !_bg_task_0._done) return;
                _bg_task_0 = (handle_state){0};
                _bg_task_0.sock = self->sock;
                _bg_task_0_started = true;
            } else {
                self->_state = 4;
        case 4:
                if (_bg_task_1_started && !_bg_task_1._done) return;
                _bg_task_1 = (handle_state){0};
                _bg_task_1.sock = self->sock;
                _bg_task_1_started = true;
            }
            self->served = self->served + 1;
            self->_state = 1;
            goto case_1;
while_1_end:
            tsc_server_close(&self->srv);
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; bool _done; } main_state;
static server_state _bg_task_2;
static bool _bg_task_2_started;
static client_state _bg_task_3;
static bool _bg_task_3_started;
static client_state _bg_task_4;
static bool _bg_task_4_started;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_state = 1;
        case 1:
            if (_bg_task_2_started && !_bg_task_2._done) return;
            _bg_task_2 = (server_state){0};
            _bg_task_2_started = true;
            self->_state = 2;
        case 2:
            if (_bg_task_3_started && !_bg_task_3._done) return;
            _bg_task_3 = (client_state){0};
            _bg_task_3.name = STR_LIT("B");
            _bg_task_3_started = true;
            self->_state = 3;
        case 3:
            if (_bg_task_4_started && !_bg_task_4._done) return;
            _bg_task_4 = (client_state){0};
            _bg_task_4.name = STR_LIT("A");
            _bg_task_4_started = true;
            self->_done = true;
            return;
    }
}

int main(void) {
    TSC_INIT();
    main_state _main_sm = {0};
    while (!_main_sm._done || (_bg_task_0_started && !_bg_task_0._done) || (_bg_task_1_started && !_bg_task_1._done) || (_bg_task_2_started && !_bg_task_2._done) || (_bg_task_3_started && !_bg_task_3._done) || (_bg_task_4_started && !_bg_task_4._done)) {
        if (!_main_sm._done) main_poll(&_main_sm);
        if (_bg_task_0_started && !_bg_task_0._done) handle_poll(&_bg_task_0);
        if (_bg_task_1_started && !_bg_task_1._done) handle_poll(&_bg_task_1);
        if (_bg_task_2_started && !_bg_task_2._done) server_poll(&_bg_task_2);
        if (_bg_task_3_started && !_bg_task_3._done) client_poll(&_bg_task_3);
        if (_bg_task_4_started && !_bg_task_4._done) client_poll(&_bg_task_4);
        if (tsc_net_wait_pending()) tsc_net_wait();
    }
    return 0;
}
