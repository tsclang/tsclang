#include "runtime.h"

typedef struct { bool _done; double _result; bool _ok; double _error; } Promise_f64;

typedef struct {
    int32_t _state; bool _done;
    Promise_f64 p;
    Promise_f64 a;
    Promise_f64 b;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->p = (Promise_f64){ ._done = true, ._result = 7, ._ok = true };
            self->a = self->p;
            self->b = self->a;
            double v = self->b._result;
            tsc_out_f64((double)(v));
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
