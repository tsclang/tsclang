#include "runtime.h"

typedef struct { int32_t value; } Builder;

static Builder Builder_set(Builder *self, int32_t v) {
    self->value = v;
    return (*self);
}

int main(void) {
    TSC_INIT();
    Builder b = {0};
    b.value = 0;
    b = Builder_set(&b, 42);
    tsc_out_i32(b.value);
    tsc_out_ch('\n');
    return 0;
}
