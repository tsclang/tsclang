#include "runtime.h"
#include "std/io.h"

typedef struct {
    int32_t _state; bool _done;
    Array_u8 data;
    TscReadAllAwaitable _await_0;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = tsc_read_all_async(tsc_stdin());
            self->_state = 1;
            /* fall through */
        case 1:
            tsc_read_all_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            self->data = self->_await_0._result;
            tsc_out_u64((uint64_t)self->data.length);
            tsc_out_ch('\n');
            goto _cleanup;
        _cleanup:
            tsc_array_free_u8(&self->data);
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
