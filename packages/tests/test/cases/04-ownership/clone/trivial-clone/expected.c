#include "runtime.h"

typedef struct { int32_t a; int32_t b; } Pair;

static Pair Pair_new(int32_t x, int32_t y) {
    Pair self = {0};
    self.a = x;
    self.b = y;
    return self;
}

static Pair Pair_clone(const Pair *self) {
    return *self;
}

int main(void) {
    TSC_INIT();
    Pair p = Pair_new(1, 2);
    Pair q = Pair_clone(&p);
    tsc_out_i32((int32_t)((uint32_t)q.a + (uint32_t)q.b));
    tsc_out_ch('\n');
    return 0;
}
