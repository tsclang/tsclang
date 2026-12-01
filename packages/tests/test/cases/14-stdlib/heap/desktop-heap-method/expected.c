#include "runtime.h"
#include <stdlib.h>

typedef struct { int32_t count; } Counter;

static Counter Counter_new(void) {
    Counter self = {0};
    self.count = 0;
    return self;
}

static void Counter_increment(Counter *self) {
    self->count = self->count + 1;
}

static int32_t Counter_get(const Counter *self) {
    return self->count;
}

static void Counter_destructor(Counter *c) {
}

int32_t _tsc_main(void) {
    Counter *_heap_0 = (Counter *)tsc_malloc(sizeof(Counter));
    *_heap_0 = Counter_new();
    Counter *c = _heap_0;
    Counter_increment(c);
    Counter_increment(c);
    int32_t _ret_1 = Counter_get(c);
    if (c != NULL) { Counter_destructor(c); tsc_free(c); }
    return _ret_1;
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(_tsc_main());
    tsc_out_ch('\n');
    return _tsc_main();
}
