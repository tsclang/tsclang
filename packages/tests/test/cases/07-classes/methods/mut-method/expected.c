#include "runtime.h"

typedef struct { int32_t value; } Counter;

static void Counter_increment(Counter *self) {
    self->value = self->value + 1;
}

int main(void) {
    TSC_INIT();
    Counter c = {0};
    c.value = 0;
    Counter_increment(&c);
    Counter_increment(&c);
    tsc_out_i32(c.value);
    tsc_out_ch('\n');
    return 0;
}
