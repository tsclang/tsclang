#include "runtime.h"

typedef struct Node Node;
struct Node { int32_t value; Node * next; };

int main(void) {
    TSC_INIT();
    Node a = { .value = 42, .next = NULL };
    tsc_out_i32(a.value);
    tsc_out_ch('\n');
    return 0;
}
