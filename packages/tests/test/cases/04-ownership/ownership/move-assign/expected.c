#include "runtime.h"

typedef struct { int32_t value; } Node;

int main(void) {
    TSC_INIT();
    Node a = {0};
    a.value = 42;
    Node b = a;
    a = (Node){0};
    tsc_out_i32(b.value);
    tsc_out_ch('\n');
    return 0;
}
