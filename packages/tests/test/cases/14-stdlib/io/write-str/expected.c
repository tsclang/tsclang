#include "runtime.h"
#include "std/io.h"

typedef struct { int32_t _state; bool _done; TscWriteStrAwaitable _await_0; } main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = tsc_write_str_async(tsc_stdout(), STR_LIT("hello\n"));
            self->_state = 1;
            /* fall through */
        case 1:
            tsc_write_str_poll(&self->_await_0);
            if (!self->_await_0._done) return;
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
