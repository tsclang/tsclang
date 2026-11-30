#include "runtime.h"

typedef struct { int32_t v; } Emitter;

int main(void) {
    TSC_INIT();
    Emitter e = { .v = 1 };
    printf("%d\n", e.v);
    return 0;
}
