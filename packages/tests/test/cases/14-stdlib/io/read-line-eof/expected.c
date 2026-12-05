#include "runtime.h"
#include "std/io.h"

typedef struct {
    int32_t _state; bool _done;
    opt_String first;
    opt_String second;
    TscReadLineAwaitable _await_0;
    TscReadLineAwaitable _await_1;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = tsc_read_line_async(tsc_stdin());
            self->_state = 1;
            /* fall through */
        case 1:
            tsc_read_line_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            self->first = tsc_read_line_take(&self->_await_0);
            if (!self->first.has_value) {
                tsc_out_str("unexpected eof\n");
            } else {
                tsc_out_str(self->first.has_value ? self->first.value.data : "null");
                tsc_out_ch('\n');
            }
            self->_await_1 = tsc_read_line_async(tsc_stdin());
            self->_state = 2;
            /* fall through */
        case 2:
            tsc_read_line_poll(&self->_await_1);
            if (!self->_await_1._done) return;
            self->second = tsc_read_line_take(&self->_await_1);
            if (!self->second.has_value) {
                tsc_out_str("eof\n");
            } else {
                tsc_out_str(self->second.has_value ? self->second.value.data : "null");
                tsc_out_ch('\n');
            }
            self->_done = true;
            return;
    }
}

int main(void) {
    TSC_INIT();
    main_state _main_sm = {0};
    while (!_main_sm._done) {
        main_poll(&_main_sm);
    }
    return 0;
}
