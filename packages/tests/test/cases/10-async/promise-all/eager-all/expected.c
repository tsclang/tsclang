#include "runtime.h"

typedef struct { int32_t _state; int _result; bool _done; } main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            int32_t x = (int32_t)1;
            int32_t y = (int32_t)2;
            tsc_out_i32((int32_t)((uint32_t)x + (uint32_t)y));
            tsc_out_ch('\n');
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
