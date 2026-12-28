#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t x; } Data;

int main(void) {
    TSC_INIT();
    Data *d = tsc_arc_alloc(sizeof(Data));
    if (d) {
        tsc_out_str("Data { ");
        tsc_out_str("x: ");
        tsc_out_i32(d->x);
        tsc_out_str(" }");
    } else {
        tsc_out_str("null");
    }
    tsc_out_ch('\n');
    tsc_arc_release(d);
    return 0;
}
