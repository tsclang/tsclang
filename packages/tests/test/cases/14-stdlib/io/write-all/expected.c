#include "runtime.h"
#include "std/io.h"

static uint8_t _lit_0[] = {72, 105, 10};
static Array_u8 data = {.data = _lit_0, .length = 3, .capacity = 3};

typedef struct { int32_t _state; bool _done; TscWriteAllAwaitable _await_0; } main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = tsc_write_all_async(tsc_stdout(), data.data, data.length);
            self->_state = 1;
            /* fall through */
        case 1:
            tsc_write_all_poll(&self->_await_0);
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
