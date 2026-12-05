#include "runtime.h"
#include "std/io.h"

typedef struct {
    int32_t _state; bool _done;
    opt_String line;
    TscReadLineAwaitable _await_0;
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
            self->line = tsc_read_line_take(&self->_await_0);
            if (!self->line.has_value) {
                tsc_out_str("eof\n");
            } else {
                tsc_out_str(self->line.has_value ? self->line.value.data : "null");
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
