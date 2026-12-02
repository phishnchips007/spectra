from spectra.graph import build_graph


def main():
    graph = build_graph()

    initial_state = {
        "messages": [],
        "incident": "payment-api restarting",
        "evidence": [],
        "findings": [],
        "hypotheses": [],
        "attempts": 0,
        "max_attempts": 3,
        "status": "pending",
    }

    result = graph.invoke(initial_state)

    print("Investigation Results:")
    print(result)


if __name__ == "__main__":
    main()
