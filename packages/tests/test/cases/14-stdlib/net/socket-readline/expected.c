#include "runtime.h"
#include "std/net.h"

typedef struct {
    int32_t _state; int _result; bool _done;
    TscSocket sock;
    opt_String line;
    TscConnectAwaitable _await_0;
    TscSocketReadLineAwaitable _await_1;
} run_state;

static void run_poll(run_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = tsc_net_connect_async(STR_LIT("127.0.0.1"), 8080);
            self->_state = 1;
            /* fall through */
        case 1:
            tsc_net_connect_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            self->sock = self->_await_0._result;
            self->_await_1 = tsc_socket_readline_async(&self->sock);
            self->_state = 2;
            /* fall through */
        case 2:
            tsc_socket_readline_poll(&self->_await_1);
            if (!self->_await_1._done) return;
            self->line = tsc_socket_readline_take(&self->_await_1);
            if (!self->line.has_value) {
                tsc_out_str("closed\n");
            } else {
                tsc_out_str(self->line.has_value ? self->line.value.data : "null");
                tsc_out_ch('\n');
            }
            tsc_socket_close(&self->sock);
            self->_done = true;
            return;
    }
}

int main(void) {
    TSC_INIT();
    return 0;
}
