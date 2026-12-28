#include "runtime.h"

typedef struct Node Node;
struct Node { int32_t v; Node *next; };

static void Node_free(Node *self) {
    if (!self) return;
    if (self->next != NULL) { Node_free(self->next); tsc_free(self->next); }
}

int main(void) {
    TSC_INIT();
    Node n = { .v = 1, .next = NULL };
    tsc_out_str("Node { ");
    tsc_out_str("v: ");
    tsc_out_i32(n.v);
    tsc_out_str(", next: ");
    if (n.next) {
        tsc_out_str("Node { ");
        tsc_out_str("v: ");
        tsc_out_i32(n.next->v);
        tsc_out_str(", next: ");
        if (n.next->next) {
            tsc_out_str("Node { ");
            tsc_out_str("v: ");
            tsc_out_i32(n.next->next->v);
            tsc_out_str(", next: ");
            if (n.next->next->next) {
                tsc_out_str("[Object]");
            } else {
                tsc_out_str("null");
            }
            tsc_out_str(" }");
        } else {
            tsc_out_str("null");
        }
        tsc_out_str(" }");
    } else {
        tsc_out_str("null");
    }
    tsc_out_str(" }");
    tsc_out_ch('\n');
    Node_free(&n);
    return 0;
}
